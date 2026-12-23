import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { Speech } from "./speech.ts";

const downloaded = (name: string) =>
  fileURLToPath(
    new URL(`../../../../../node_modules/.cache/lumkin/speech/${name}`, import.meta.url),
  );
const models = {
  transcriber: downloaded("cohere-transcribe-2.0-nano-Q4_K_M.gguf"),
  detector: downloaded("silero-vad-v6.2-F32.gguf"),
};
const here = existsSync(models.transcriber) && existsSync(models.detector);

const tone = Effect.promise(() => readFile(new URL("../tones/tone.ogg", import.meta.url))).pipe(
  Effect.map((bytes) => ({
    size: bytes.length,
    read: (offset: number, bytesToRead: number) =>
      Effect.succeed(new Uint8Array(bytes.subarray(offset, offset + bytesToRead))),
  })),
);

const running = Effect.promise(() =>
  promisify(execFile)("pgrep", ["-P", String(process.pid), "-f", "main.ts speech"]).then(
    ({ stdout }) => stdout.trim().split("\n").map(Number),
    () => [],
  ),
);

describe("transcribing on the server itself", { concurrent: false }, () => {
  it.live("says it couldn't when there is no model", () =>
    Effect.gen(function* () {
      const { transcribe } = yield* Speech;

      expect(yield* Effect.flip(transcribe(yield* tone))).toMatchObject({ why: "unavailable" });
      expect(yield* running).toEqual([]);
    }).pipe(
      Effect.provide(Speech.layerFrom({ transcriber: "/missing.gguf", detector: "/missing.gguf" })),
    ),
  );

  it.live("says a file with no sound in it can't be used", () =>
    Effect.gen(function* () {
      const { transcribe } = yield* Speech;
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
    }).pipe(Effect.provide(Speech.layerFrom(models))),
  );

  it.live.skipIf(!here)(
    "hears no words in a tone, and starts again after it is killed",
    () =>
      Effect.gen(function* () {
        const { transcribe } = yield* Speech;
        const recording = yield* tone;

        expect(yield* transcribe(recording)).toBe("");
        const [first = 0] = yield* running;
        process.kill(first, "SIGKILL");

        expect(yield* transcribe(recording)).toBe("");
        const [second] = yield* running;
        expect(second).not.toBe(first);

        yield* Effect.sleep("1500 millis");
        expect(yield* running).toEqual([]);
      }).pipe(Effect.provide(Speech.layerFrom(models, "1 second"))),
    30_000,
  );
});
