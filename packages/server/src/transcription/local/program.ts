import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect } from "effect";
import type * as TranscribeCpp from "transcribe-cpp";

import { hasMemoryFor } from "#memory.ts";
import { answerParent } from "#programs.ts";
import { unpacked } from "#unpacked.ts";
import { sampleRate, samplesIn } from "../samples.ts";
import { quietest } from "./quiet.ts";

export type Models = { readonly transcriber: string; readonly detector: string };

export type Start = Models & { readonly directory: string };
export type Ask = { readonly audio: Uint8Array; readonly last: boolean };
export type Answer =
  | { readonly type: "heard"; readonly text: string; readonly left: number }
  | { readonly type: "unusable"; readonly message: string };

const memoryNeeded = 700 * 1024 ** 2;
const mostThreads = 4;
const cutWithin = 30 * sampleRate;
const pause = 0.3 * sampleRate;

const load = async ({ directory, transcriber, detector }: Start) => {
  if (!hasMemoryFor(memoryNeeded)) {
    throw new Error("There isn't enough free memory");
  }
  const { TranscribeModel }: typeof TranscribeCpp = sea.isSea()
    ? createRequire(join(await unpacked(directory, "transcribe"), "package.json"))(
        "./node_modules/transcribe-cpp/dist/index.js",
      )
    : await import("transcribe-cpp");

  return {
    detector: await TranscribeModel.load(detector, { backend: "cpu" }),
    transcriber: await TranscribeModel.load(transcriber, { backend: "cpu" }),
  };
};

type Loaded = Awaited<ReturnType<typeof load>>;

const spoken = async ({ detector }: Loaded, samples: Float32Array) => {
  using session = detector.createVadSession();
  const { segments } = await session.run(samples, { minSilenceMs: 2000, speechPadMs: 400 });
  const kept = new Float32Array(
    segments.reduce((length, { startSample, endSample }) => length + endSample - startSample, 0),
  );
  let at = 0;

  for (const { startSample, endSample } of segments) {
    kept.set(samples.subarray(startSample, endSample), at);
    at += endSample - startSample;
  }

  return kept;
};

const wordsIn = async (models: Loaded, samples: Float32Array) => {
  const speech = await spoken(models, samples);

  if (speech.length === 0) {
    return "";
  }
  using session = models.transcriber.createSession({
    nThreads: Math.min(mostThreads, availableParallelism()),
  });
  const { text, truncated } = await session.run(speech, { timestamps: "none" });

  if (truncated) {
    throw new Error("The words were cut short");
  }

  return text;
};

const hear = Effect.fn("localTranscription.hear")(function* (models: Loaded, { audio, last }: Ask) {
  const samples = yield* samplesIn({
    size: audio.length,
    read: (offset, bytesToRead) => Effect.succeed(audio.subarray(offset, offset + bytesToRead)),
  });

  if (samples === null) {
    return { type: "heard", text: "", left: 0 } satisfies Answer;
  }
  const until =
    last || samples.length < 2 * cutWithin ? samples.length : quietest(samples, cutWithin, pause);
  const text = yield* Effect.promise(() => wordsIn(models, samples.subarray(0, until)));

  return { type: "heard", text, left: (samples.length - until) / sampleRate } satisfies Answer;
});

export const answer = answerParent(async (start: Start) => {
  const models = await load(start);

  return (ask: Ask) =>
    hear(models, ask).pipe(
      Effect.catchTag("SoundError", ({ cause }) =>
        Effect.succeed({ type: "unusable", message: String(cause) } satisfies Answer),
      ),
    );
});
