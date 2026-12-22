import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";

import { Effect, Fiber } from "effect";

export interface Release {
  readonly version: string;
  readonly platform: string;
  readonly checksum: string;
  readonly size: number;
}

declare const LUMKIN_CLAUDE_CODE: Release | undefined;

export const release: Release | undefined =
  typeof LUMKIN_CLAUDE_CODE === "object" ? LUMKIN_CLAUDE_CODE : undefined;

export const anthropic = "https://downloads.claude.ai/claude-code-releases";

export type Download =
  | { readonly _tag: "Absent" }
  | { readonly _tag: "Ready"; readonly path: string }
  | { readonly _tag: "Downloading"; readonly received: number; readonly total: number | null }
  | { readonly _tag: "Failed"; readonly message: string };

export const downloader = Effect.fn("claudeCodeDownload.make")(function* (
  release: Release,
  directory: string,
  from: string = anthropic,
) {
  const scope = yield* Effect.scope;
  const folder = join(directory, release.version);
  const path = join(folder, "claude");
  let state: Download | undefined;

  const download = Effect.tryPromise({
    try: async (signal) => {
      await mkdir(folder, { recursive: true });
      const response = await fetch(`${from}/${release.version}/${release.platform}/claude.zst`, {
        signal,
      });
      if (!response.ok || response.body === null) {
        throw new Error(`The download answered ${response.status}.`);
      }
      const total = Number(response.headers.get("content-length")) || null;
      const hash = createHash("sha256");
      const partial = `${path}.partial`;
      let received = 0;

      state = { _tag: "Downloading", received, total };
      await pipeline(
        Readable.fromWeb(response.body),
        new Transform({
          transform(chunk: Buffer, _, done) {
            received += chunk.length;
            state = { _tag: "Downloading", received, total };
            done(null, chunk);
          },
        }),
        createZstdDecompress(),
        new Transform({
          transform(chunk: Buffer, _, done) {
            hash.update(chunk);
            done(null, chunk);
          },
        }),
        createWriteStream(partial, { mode: 0o755 }),
        { signal },
      );
      if (hash.digest("hex") !== release.checksum) {
        await rm(partial, { force: true });
        throw new Error("What was downloaded isn't the Claude Code it should be.");
      }
      await rename(partial, path);
      for (const other of await readdir(directory)) {
        if (other !== release.version) {
          await rm(join(directory, other), { recursive: true, force: true });
        }
      }
    },
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  }).pipe(
    Effect.match({
      onSuccess: (): Download => ({ _tag: "Ready", path }),
      onFailure: (message): Download => ({ _tag: "Failed", message }),
    }),
    Effect.tap((ended) =>
      Effect.sync(() => {
        state = ended;
      }),
    ),
    Effect.tap((ended) =>
      ended._tag === "Failed"
        ? Effect.logWarning(`Couldn't download Claude Code: ${ended.message}`)
        : Effect.void,
    ),
    Effect.withSpan("claudeCodeDownload.download", {
      attributes: { "claude_code.version": release.version },
    }),
  );

  let running: Fiber.Fiber<Download> | undefined;
  const wantedBy = new Set<string>();

  const start = Effect.fnUntraced(function* (memberId: string) {
    if (state?._tag !== "Downloading") {
      wantedBy.clear();
      state = { _tag: "Downloading", received: 0, total: null };
      running = yield* Effect.forkIn(download, scope);
    }
    wantedBy.add(memberId);

    return state;
  });

  const cancel = Effect.fnUntraced(function* (memberId: string) {
    wantedBy.delete(memberId);

    if (wantedBy.size > 0 || state?._tag !== "Downloading" || running === undefined) {
      return;
    }
    yield* Fiber.interrupt(running);
    yield* Effect.promise(() => rm(folder, { recursive: true, force: true }));
    running = undefined;
    state = undefined;
  });

  const look = Effect.gen(function* () {
    if (state === undefined || state._tag === "Ready") {
      const present = yield* Effect.promise(() =>
        stat(path).then(
          ({ size }) => size === release.size,
          () => false,
        ),
      );

      state = present ? { _tag: "Ready", path } : undefined;
    }

    return state ?? ({ _tag: "Absent" } satisfies Download);
  });

  const finished = Effect.fnUntraced(function* (memberId: string) {
    const now = yield* look;

    if (now._tag === "Ready") {
      return now;
    }
    yield* start(memberId);

    if (running !== undefined) {
      yield* Fiber.await(running);
    }

    return yield* look;
  });

  return { state: look, start, cancel, finished };
});

export type Downloader = Effect.Success<ReturnType<typeof downloader>>;
