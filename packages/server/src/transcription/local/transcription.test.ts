import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, type Duration, Effect, Layer } from "effect";

import { published, TranscriptionModels } from "./models.ts";
import { LocalTranscription } from "./transcription.ts";

const cached = (name: string) =>
  fileURLToPath(
    new URL(`../../../../../node_modules/.cache/lumkin/transcription/${name}`, import.meta.url),
  );
const here =
  existsSync(cached(published.transcriber.name)) && existsSync(cached(published.detector.name));

const InNewFolder = Layer.unwrap(
  Effect.map(
    Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "lumkin-transcribe-"))),
      (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
    ),
    (folder) => ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder })),
  ),
);

const notModel = "Not a model";
const wrongFile = {
  url: `data:text/plain,${encodeURIComponent(notModel)}`,
  checksum: createHash("sha256").update(notModel).digest("hex"),
  size: notModel.length,
};
const NotModels = TranscriptionModels.layerFrom({
  detector: { ...wrongFile, name: "detector" },
  transcriber: { ...wrongFile, name: "transcriber" },
});

const nowhere = "data:,";
const PublishedModels = TranscriptionModels.layerFrom({
  detector: { ...published.detector, url: nowhere },
  transcriber: { ...published.transcriber, url: nowhere },
});

const linked = Effect.gen(function* () {
  const { paths } = yield* TranscriptionModels;

  yield* Effect.promise(async () => {
    for (const path of [paths.detector, paths.transcriber]) {
      await mkdir(dirname(path), { recursive: true });
      await symlink(cached(basename(path)), path);
    }
  });
});

const locally = (models: typeof NotModels, idle: Duration.Input = "5 minutes") =>
  LocalTranscription.layerIdle(idle).pipe(Layer.provideMerge(models), Layer.provide(InNewFolder));

const tone = Effect.promise(() => readFile(new URL("../tones/tone.ogg", import.meta.url))).pipe(
  Effect.map((bytes) => ({
    size: bytes.length,
    read: (offset: number, bytesToRead: number) =>
      Effect.succeed(new Uint8Array(bytes.subarray(offset, offset + bytesToRead))),
  })),
);

const running = Effect.promise(() =>
  promisify(execFile)("pgrep", ["-P", String(process.pid), "-f", "main.ts transcribe"]).then(
    ({ stdout }) => stdout.trim().split("\n").map(Number),
    () => [],
  ),
);

describe("transcribing on the server itself", { concurrent: false }, () => {
  it.live("says it couldn't when the model doesn't work", () =>
    Effect.gen(function* () {
      const { transcribe } = yield* LocalTranscription;

      expect(yield* Effect.flip(transcribe(yield* tone))).toMatchObject({ why: "unavailable" });
      expect(yield* running).toEqual([]);
    }).pipe(Effect.provide(locally(NotModels))),
  );

  it.live("says a file with no sound in it can't be used", () =>
    Effect.gen(function* () {
      const { transcribe } = yield* LocalTranscription;
      const words = new TextEncoder().encode("Only words");

      expect(
        yield* Effect.flip(
          transcribe({
            size: words.length,
            read: (offset, bytesToRead) =>
              Effect.succeed(words.subarray(offset, offset + bytesToRead)),
          }),
        ),
      ).toMatchObject({ why: "unusable" });
      expect(yield* running).toEqual([]);
    }).pipe(Effect.provide(locally(NotModels))),
  );

  it.live.skipIf(!here)(
    "hears no words in a tone, and starts again after it is killed",
    () =>
      Effect.gen(function* () {
        const { transcribe } = yield* LocalTranscription;
        const recording = yield* tone;

        yield* linked;
        expect(yield* transcribe(recording)).toBe("");
        const [first = 0] = yield* running;
        process.kill(first, "SIGKILL");

        expect(yield* transcribe(recording)).toBe("");
        const [second] = yield* running;
        expect(second).not.toBe(first);

        yield* Effect.sleep("1500 millis");
        expect(yield* running).toEqual([]);
      }).pipe(Effect.provide(locally(PublishedModels, "1 second"))),
    30_000,
  );
});
