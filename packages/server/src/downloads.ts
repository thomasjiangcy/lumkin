import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough, Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createZstdDecompress } from "node:zlib";

import { Effect, Fiber, Semaphore } from "effect";
import unbzip2 from "unbzip2-stream";

import { flush } from "./disk.ts";
import { overHttp1 } from "./slow-http2-workaround.ts";
import { unzip } from "./unzip.ts";

export type Wanted = {
  readonly url: string;
  readonly name: string;
  readonly checksum: string;
  readonly size: number;
  readonly packed?: "zstd" | "bz2" | "zip" | "tar.gz" | "tar.zstd";
  readonly strip?: number;
  readonly parts?: ReadonlyArray<string>;
};

export type Download =
  | { readonly _tag: "Absent" }
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Downloading"; readonly received: number; readonly total: number | null }
  | { readonly _tag: "Failed"; readonly message: string };

const each = (chunkOf: (chunk: Buffer) => void) =>
  new Transform({
    transform(chunk: Buffer, _, done) {
      chunkOf(chunk);
      done(null, chunk);
    },
  });

const unpacking = ({ packed }: Wanted) =>
  packed === "zstd" || packed === "tar.zstd"
    ? createZstdDecompress()
    : packed === "bz2"
      ? unbzip2()
      : new PassThrough();

type Unpack = (archive: string, folder: string, signal: AbortSignal) => Promise<void>;

const untar =
  (...options: ReadonlyArray<string>): Unpack =>
  async (archive, folder, signal) => {
    await mkdir(folder);
    const run = promisify(execFile);

    await run("tar", ["-xf", archive, "-C", folder, ...options], { signal });
    await run("chmod", ["-R", "u+rwX", folder], { signal });
  };

const intoFolder = ({ packed, strip = 0, parts = [] }: Wanted): Unpack | undefined => {
  switch (packed) {
    case "zip":
      return unzip;
    case "tar.gz":
      return untar("-z", `--strip-components=${strip}`, ...parts);
    case "tar.zstd":
      return untar(`--strip-components=${strip}`, ...parts);
    default:
      return undefined;
  }
};

const present = (file: Wanted, folder: string) =>
  stat(join(folder, file.name)).then(
    (found) => (intoFolder(file) !== undefined ? found.isDirectory() : found.size === file.size),
    () => false,
  );

export const downloader = Effect.fn("downloads.make")(function* (
  what: string,
  version: string,
  files: ReadonlyArray<Wanted>,
  directory: string,
) {
  const scope = yield* Effect.scope;
  const folder = join(directory, version);
  const allSizes = files.reduce((sum, { size }) => sum + size, 0);
  let state: Download | undefined;

  const fetchOne = async (file: Wanted, before: number, signal: AbortSignal) => {
    const response = await fetch(file.url, { ...overHttp1, signal });

    if (!response.ok || response.body === null) {
      throw new Error(`The download answered ${response.status}.`);
    }
    const length = Number(response.headers.get("content-length")) || null;
    const total = length === null ? null : allSizes - file.size + length;
    const path = join(folder, file.name);
    const partial = `${path}.partial`;
    const hash = createHash("sha256");
    let received = before;

    state = { _tag: "Downloading", received, total };
    await pipeline(
      Readable.fromWeb(response.body),
      each((chunk) => {
        received += chunk.length;
        state = { _tag: "Downloading", received, total };
      }),
      unpacking(file),
      each((chunk) => hash.update(chunk)),
      createWriteStream(partial, { mode: 0o755 }),
      { signal },
    );
    if (hash.digest("hex") !== file.checksum) {
      await rm(partial, { force: true });
      throw new Error(`What was downloaded isn't the ${what} it should be.`);
    }
    const unpack = intoFolder(file);

    if (unpack !== undefined) {
      const unpacked = `${path}.unpacking`;

      await rm(unpacked, { recursive: true, force: true });
      await unpack(partial, unpacked, signal);
      await flush(unpacked);
      await rm(partial);
      await rename(unpacked, path);
    } else {
      await flush(partial);
      await rename(partial, path);
    }
  };

  const fetchAll = async (signal: AbortSignal) => {
    let before = 0;

    await mkdir(folder, { recursive: true });
    for (const file of files) {
      if (!(await present(file, folder))) {
        await fetchOne(file, before, signal);
      }
      before += file.size;
    }
    for (const other of await readdir(directory)) {
      if (other !== version) {
        await rm(join(directory, other), { recursive: true, force: true });
      }
    }
  };

  let writing: Promise<void> | undefined;

  const download = Effect.tryPromise({
    try: (signal) => (writing = fetchAll(signal)),
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  }).pipe(
    Effect.match({
      onSuccess: (): Download => ({ _tag: "Ready" }),
      onFailure: (message): Download => ({ _tag: "Failed", message }),
    }),
    Effect.tap((ended) =>
      Effect.sync(() => {
        state = ended;
      }),
    ),
    Effect.tap((ended) =>
      ended._tag === "Failed"
        ? Effect.logWarning(`Couldn't download ${what}: ${ended.message}`)
        : Effect.void,
    ),
    Effect.withSpan("downloads.download", {
      attributes: { "download.what": what, "download.version": version },
    }),
  );

  let running: Fiber.Fiber<Download> | undefined;
  const wantedBy = new Set<string>();
  const oneAtATime = yield* Semaphore.make(1);

  const start = Effect.fnUntraced(
    function* (memberId: string) {
      if (state?._tag !== "Downloading") {
        wantedBy.clear();
        state = { _tag: "Downloading", received: 0, total: null };
        running = yield* Effect.forkIn(download, scope);
      }
      wantedBy.add(memberId);

      return state;
    },
    (effect) => oneAtATime.withPermit(effect),
  );

  const cancel = Effect.fnUntraced(
    function* (memberId: string) {
      wantedBy.delete(memberId);

      if (wantedBy.size > 0 || state?._tag !== "Downloading" || running === undefined) {
        return;
      }
      yield* Fiber.interrupt(running);
      yield* Effect.promise(() => Promise.allSettled([writing]));
      yield* Effect.promise(() => rm(folder, { recursive: true, force: true }));
      running = undefined;
      state = undefined;
    },
    (effect) => oneAtATime.withPermit(effect),
  );

  const look = Effect.gen(function* () {
    const before = state;

    if (before === undefined || before._tag === "Ready") {
      const all = yield* Effect.promise(() =>
        Promise.all(files.map((file) => present(file, folder))),
      );

      if (state === before) {
        state = all.every(Boolean) ? { _tag: "Ready" } : undefined;
      }
    }

    return state ?? ({ _tag: "Absent" } satisfies Download);
  });

  const ended = Effect.gen(function* () {
    if (running !== undefined) {
      yield* Fiber.await(running);
    }

    return yield* look;
  });

  const finished = Effect.fnUntraced(function* (memberId: string) {
    const now = yield* look;

    if (now._tag === "Ready") {
      return now;
    }
    yield* start(memberId);

    return yield* ended;
  });

  return { folder, state: look, start, cancel, ended, finished };
});

export type Downloader = Effect.Success<ReturnType<typeof downloader>>;
