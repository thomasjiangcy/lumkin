import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { availableParallelism, freemem, setPriority } from "node:os";
import { join } from "node:path";
import * as sea from "node:sea";

import { Cause, Effect, Queue } from "effect";
import type * as TranscribeCpp from "transcribe-cpp";

import { unpacked } from "#unpacked.ts";
import { sampleRate, samplesIn } from "../samples.ts";
import { quietest } from "./quiet.ts";

export type Models = { readonly transcriber: string; readonly detector: string };

export type ToProgram =
  | ({ readonly type: "start"; readonly directory: string } & Models)
  | { readonly type: "hear"; readonly audio: Uint8Array; readonly last: boolean };

export type FromProgram =
  | { readonly type: "ready" }
  | { readonly type: "heard"; readonly text: string; readonly left: number }
  | { readonly type: "unusable"; readonly message: string }
  | { readonly type: "failed"; readonly message: string };

const memoryNeeded = 700 * 1024 ** 2;
const mostThreads = 4;
const cutWithin = 30 * sampleRate;
const pause = 0.3 * sampleRate;

const giveWay = Effect.promise(async () => {
  setPriority(10);

  if (process.platform === "linux") {
    await writeFile("/proc/self/oom_score_adj", "1000");
  }
});

const load = async ({
  directory,
  transcriber,
  detector,
}: Extract<ToProgram, { type: "start" }>) => {
  if (process.platform === "linux" && freemem() < memoryNeeded) {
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

const hear = Effect.fn("localTranscription.hear")(function* (
  models: Loaded,
  { audio, last }: Extract<ToProgram, { type: "hear" }>,
) {
  const samples = yield* samplesIn({
    size: audio.length,
    read: (offset, bytesToRead) => Effect.succeed(audio.subarray(offset, offset + bytesToRead)),
  });

  if (samples === null) {
    return { type: "heard", text: "", left: 0 } satisfies FromProgram;
  }
  const until =
    last || samples.length < 2 * cutWithin ? samples.length : quietest(samples, cutWithin, pause);
  const text = yield* Effect.promise(() => wordsIn(models, samples.subarray(0, until)));

  return { type: "heard", text, left: (samples.length - until) / sampleRate } satisfies FromProgram;
});

const say = (message: FromProgram) => Effect.sync(() => process.send?.(message));

export const answerParent = Effect.gen(function* () {
  const asked = yield* Queue.unbounded<ToProgram>();

  process.on("message", (message: ToProgram) => Queue.offerUnsafe(asked, message));
  process.on("disconnect", () => process.kill(process.pid, "SIGKILL"));
  yield* giveWay;

  const first = yield* Queue.take(asked);

  if (first.type !== "start") {
    return;
  }
  const models = yield* Effect.promise(() => load(first));

  yield* say({ type: "ready" });

  for (;;) {
    const next = yield* Queue.take(asked);

    if (next.type === "hear") {
      yield* hear(models, next).pipe(
        Effect.catchTag("SoundError", ({ cause }) =>
          Effect.succeed({ type: "unusable", message: String(cause) } satisfies FromProgram),
        ),
        Effect.flatMap(say),
      );
    }
  }
}).pipe(Effect.catchCause((cause) => say({ type: "failed", message: Cause.pretty(cause) })));
