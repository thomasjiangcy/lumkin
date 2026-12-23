import { type ChildProcess, spawn } from "node:child_process";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import { Context, Data, Duration, Effect, Layer, Queue, RcRef, Semaphore } from "effect";

import { runtime } from "#unpacked.ts";
import { soundIn } from "../sound.ts";
import { NotTranscribed, type Transcribe } from "../transcription.ts";
import { TranscriptionModels } from "./models.ts";
import type { FromProgram, Models, ToProgram } from "./program.ts";

class NotDownloaded extends Data.TaggedError("NotDownloaded") {}

class Stopped extends Data.TaggedError("Stopped")<{ readonly message: string }> {}

const partLasts = 300;
const program = sea.isSea() ? [] : [fileURLToPath(new URL("../../cli/main.ts", import.meta.url))];

const start = Effect.fn("localTranscription.start")(function* (directory: string, models: Models) {
  const answers = yield* Queue.unbounded<FromProgram>();
  const child = yield* Effect.acquireRelease(
    Effect.sync((): ChildProcess => {
      const stopped = (message: string) => Queue.offerUnsafe(answers, { type: "failed", message });
      const child = spawn(process.execPath, [...program, "transcribe"], {
        env: {},
        serialization: "advanced",
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      child.on("message", (message: FromProgram) => Queue.offerUnsafe(answers, message));
      child.on("error", ({ message }) => stopped(message));
      child.on("exit", (code, signal) => stopped(`It stopped with ${signal ?? code}`));

      return child;
    }),
    (child) =>
      Effect.callback<void>((resume) => {
        if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
          resume(Effect.void);
        } else {
          child.once("exit", () => resume(Effect.void));
          child.kill("SIGKILL");
        }
      }),
  );
  const ask = Effect.fnUntraced(function* (message: ToProgram) {
    yield* Effect.callback<void, Stopped>((resume) => {
      child.send(message, (error) =>
        resume(error === null ? Effect.void : Effect.fail(new Stopped({ message: error.message }))),
      );
    });
    const answer = yield* Queue.take(answers);

    return answer.type === "failed" ? yield* new Stopped(answer) : answer;
  });

  yield* ask({ type: "start", directory, ...models });

  return ask;
});

export class LocalTranscription extends Context.Service<
  LocalTranscription,
  { readonly transcribe: Transcribe }
>()("lumkin/transcription/LocalTranscription") {
  static readonly layerIdle = (idle: Duration.Input) =>
    Layer.effect(
      LocalTranscription,
      Effect.gen(function* () {
        const directory = yield* runtime;
        const { finished, paths } = yield* TranscriptionModels;
        const running = yield* RcRef.make({
          acquire: Effect.gen(function* () {
            const { _tag } = yield* finished("transcription");

            return yield* _tag === "Ready" ? start(directory, paths) : new NotDownloaded();
          }),
          idleTimeToLive: idle,
        });
        const oneAtATime = yield* Semaphore.make(1);

        const hear = (audio: Uint8Array, last: boolean) =>
          RcRef.get(running).pipe(
            Effect.flatMap((ask) => ask({ type: "hear", audio, last })),
            Effect.timeout(Duration.minutes(10)),
            Effect.onError(() => RcRef.invalidate(running)),
            Effect.scoped,
            Effect.retry({ times: 1, while: ({ _tag }) => _tag === "Stopped" }),
            (heard) => oneAtATime.withPermit(heard),
          );

        return {
          transcribe: Effect.fn("localTranscription.transcribe")(
            function* (recording) {
              const sound = yield* soundIn(recording);
              const texts: Array<string> = [];
              let from = 0;

              while (sound !== null && from < sound.seconds) {
                const to = Math.min(sound.seconds, from + partLasts);
                const answer = yield* hear(yield* sound.between(from, to), to === sound.seconds);

                if (answer.type !== "heard") {
                  return yield* new NotTranscribed({ why: "unusable" });
                }
                texts.push(answer.text.trim());
                from = to - answer.left;
              }

              return texts.filter((text) => text !== "").join(" ");
            },
            Effect.scoped,
            Effect.tapError((error) =>
              Effect.logWarning("Couldn't transcribe a recording on this server", { error }),
            ),
            Effect.catchTags({
              SoundError: () => Effect.fail(new NotTranscribed({ why: "unusable" })),
              NotDownloaded: () => Effect.fail(new NotTranscribed({ why: "unavailable" })),
              Stopped: () => Effect.fail(new NotTranscribed({ why: "unavailable" })),
              TimeoutError: () => Effect.fail(new NotTranscribed({ why: "unavailable" })),
            }),
          ),
        };
      }),
    );

  static readonly layer = LocalTranscription.layerIdle("5 minutes");
}
