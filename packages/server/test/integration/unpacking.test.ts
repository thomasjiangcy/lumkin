import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { downloader } from "#downloads.ts";
import { removeOthers } from "#unpacked.ts";

const zip = Buffer.from(
  "UEsDBAoAAAAAAOKznF0AAAAAAAAAAAAAAAAIAAAAYnJvd3Nlci9QSwMECgAAAAAA4rOcXQAAAAAAAAAAAAAAAA0AAABicm93c2VyL2RlZXAvUEsDBAoAAAAAAOKznF2GtKjWBgAAAAYAAAAWAAAAYnJvd3Nlci9kZWVwL3dvcmRzLnR4dHdvcmRzClBLAwQKAAAAAADis5xdfDRV3BYAAAAWAAAADAAAAGJyb3dzZXIvb3BlbiMhL2Jpbi9zaAplY2hvIG9wZW5lZApQSwECHgMKAAAAAADis5xdAAAAAAAAAAAAAAAACAAAAAAAAAAAABAA7UEAAAAAYnJvd3Nlci9QSwECHgMKAAAAAADis5xdAAAAAAAAAAAAAAAADQAAAAAAAAAAABAA7UEmAAAAYnJvd3Nlci9kZWVwL1BLAQIeAwoAAAAAAOKznF2GtKjWBgAAAAYAAAAWAAAAAAAAAAEAAACkgVEAAABicm93c2VyL2RlZXAvd29yZHMudHh0UEsBAh4DCgAAAAAA4rOcXXw0VdwWAAAAFgAAAAwAAAAAAAAAAQAAAO2BiwAAAGJyb3dzZXIvb3BlblBLBQYAAAAABAAEAO8AAADLAAAAAAA=",
  "base64",
);

const zipServer = (zip: Buffer) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.callback<ReturnType<typeof createServer>>((resume) => {
        const server = createServer((_, response) => response.end(zip));

        server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
      }),
      (server) => Effect.sync(() => server.close()),
    ),
    (server) => {
      const { port }: AddressInfo = JSON.parse(JSON.stringify(server.address()));

      return `http://127.0.0.1:${port}/browser.zip`;
    },
  );

const downloading = Effect.fnUntraced(function* (
  checksum: string,
  contents = zip,
  packed: "zip" | "tar.gz" = "zip",
) {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();
  const file = {
    url: yield* zipServer(contents),
    name: "unpacked",
    checksum,
    size: contents.length,
    packed,
    strip: 1,
  };

  return yield* downloader("browser", "one", [file], directory);
});

it.live("unpacks a bz2 into a program that runs", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const program = "#!/bin/sh\necho opened\n";
    const packed = Buffer.from(
      "QlpoOTFBWSZTWV9TaMcAAAJRgAAQaACeYcgAIAAxTAABQyYjYpPRDwKvDsUSpCN/F3JFOFCQX1Noxw==",
      "base64",
    );
    const download = yield* downloader(
      "program",
      "one",
      [
        {
          url: yield* zipServer(packed),
          name: "program",
          checksum: createHash("sha256").update(program).digest("hex"),
          size: program.length,
          packed: "bz2",
        },
      ],
      yield* fs.makeTempDirectoryScoped(),
    );

    expect(yield* download.finished("me")).toEqual({ _tag: "Ready" });
    expect(execFileSync(join(download.folder, "program"), { encoding: "utf8" })).toBe("opened\n");
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("unpacks a zip once it's what it should be", () =>
  Effect.gen(function* () {
    const download = yield* downloading(createHash("sha256").update(zip).digest("hex"));

    expect(yield* download.finished("me")).toEqual({ _tag: "Ready" });
    const folder = join(download.folder, "unpacked/browser");

    expect(readFileSync(join(folder, "deep/words.txt"), "utf8")).toBe("words\n");
    expect(statSync(join(folder, "deep/words.txt")).mode & 0o111).toBe(0);
    expect(execFileSync(join(folder, "open"), { encoding: "utf8" })).toBe("opened\n");
    expect(readdirSync(download.folder)).toEqual(["unpacked"]);
    expect(yield* download.state).toEqual({ _tag: "Ready" });
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("unpacks a tar without the folder everything in it is in", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const from = yield* fs.makeTempDirectoryScoped();

    mkdirSync(join(from, "tool-1.0/lib"), { recursive: true });
    writeFileSync(join(from, "tool-1.0/tool"), "#!/bin/sh\necho opened\n", { mode: 0o755 });
    writeFileSync(join(from, "tool-1.0/lib/words.txt"), "words\n");
    const tar = execFileSync("tar", ["-czf", "-", "-C", from, "tool-1.0"]);
    const download = yield* downloading(
      createHash("sha256").update(tar).digest("hex"),
      tar,
      "tar.gz",
    );

    expect(yield* download.finished("me")).toEqual({ _tag: "Ready" });
    const folder = join(download.folder, "unpacked");

    expect(execFileSync(join(folder, "tool"), { encoding: "utf8" })).toBe("opened\n");
    expect(readFileSync(join(folder, "lib/words.txt"), "utf8")).toBe("words\n");
    expect(readdirSync(download.folder)).toEqual(["unpacked"]);
    expect(yield* download.state).toEqual({ _tag: "Ready" });
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("unpacks a tar with a folder nobody may change, and a link to one outside it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const from = yield* fs.makeTempDirectoryScoped();
    const closed = join(yield* fs.makeTempDirectoryScoped(), "closed");

    mkdirSync(closed, { mode: 0 });
    mkdirSync(join(from, "tool-1.0/kept"), { recursive: true });
    symlinkSync(dirname(closed), join(from, "tool-1.0/link"));
    chmodSync(join(from, "tool-1.0/kept"), 0o500);
    const tar = execFileSync("tar", ["-czf", "-", "-C", from, "tool-1.0"]);
    const download = yield* downloading(
      createHash("sha256").update(tar).digest("hex"),
      tar,
      "tar.gz",
    );

    expect(yield* download.finished("me")).toEqual({ _tag: "Ready" });
    expect(readdirSync(join(download.folder, "unpacked")).toSorted()).toEqual(["kept", "link"]);
    expect(statSync(join(download.folder, "unpacked/kept")).mode & 0o700).toBe(0o700);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("leaves nothing of a download that's cancelled, wherever it had got to", () =>
  Effect.gen(function* () {
    const download = yield* downloading(createHash("sha256").update(zip).digest("hex"));

    for (let turns = 0; turns < 300; turns += 1) {
      yield* download.start("me");
      yield* Effect.promise(() => setTimeout(turns / 50));
      yield* download.cancel("me");
      if ((yield* download.state)._tag === "Ready") {
        rmSync(download.folder, { recursive: true });
      }
      expect(existsSync(download.folder)).toBe(false);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("doesn't unpack a zip that isn't", () =>
  Effect.gen(function* () {
    const download = yield* downloading("0".repeat(64));

    expect(yield* download.finished("me")).toMatchObject({ _tag: "Failed" });
    expect(existsSync(join(download.folder, "unpacked"))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("keeps nothing of a zip that reaches outside its folder", () =>
  Effect.gen(function* () {
    const reaching = Buffer.from(
      zip.toString("latin1").replaceAll("browser/open", "../../x/open"),
      "latin1",
    );
    const checksum = createHash("sha256").update(reaching).digest("hex");
    const download = yield* downloading(checksum, reaching);

    expect(yield* download.finished("me")).toMatchObject({ _tag: "Failed" });
    expect(existsSync(join(download.folder, "unpacked"))).toBe(false);
    expect(existsSync(join(download.folder, "../../x"))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);

it.live("removes what older versions unpacked, and nothing else", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const files = ["embed/0.1.0", "embed/0.2.0", "embed/0.3.0", "transcribe/0.1.0"].map((folder) =>
      join(directory, folder, "node_modules/engine.js"),
    );
    for (const file of files) {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, "");
    }

    yield* Effect.promise(() => removeOthers(join(directory, "embed/0.3.0")));

    expect(files.map((file) => existsSync(file))).toEqual([false, false, true, true]);
    expect(readdirSync(join(directory, "embed"))).toEqual(["0.3.0"]);
  }).pipe(Effect.scoped, Effect.provide(NodeFileSystem.layer)),
);
