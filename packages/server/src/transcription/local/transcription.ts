import { Context, Data, Duration, Effect, Layer, RcRef, Semaphore } from "effect";

import { startProgram } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import { soundIn } from "../sound.ts";
import { NotTranscribed, type Transcribe } from "../transcription.ts";
import { TranscriptionModels } from "./models.ts";
import type { Answer, Ask, Start } from "./program.ts";

class NotDownloaded extends Data.TaggedError("NotDownloaded") {}

const partLasts = 300;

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

            return yield* _tag === "Ready"
              ? startProgram<Start, Ask, Answer>("transcribe", { directory, ...paths })
              : new NotDownloaded();
          }),
          idleTimeToLive: idle,
        });
        const oneAtATime = yield* Semaphore.make(1);

        const hear = (audio: Uint8Array, last: boolean) =>
          RcRef.get(running).pipe(
            Effect.flatMap(({ ask }) => ask({ audio, last })),
            Effect.timeout(Duration.minutes(10)),
            Effect.onError(() => RcRef.invalidate(running)),
            Effect.scoped,
            Effect.retry({ times: 1, while: ({ _tag }) => _tag === "Stopped" }),
            (heard) => oneAtATime.withPermit(heard),
          );

        return {
          transcribe: Effect.fn("localTranscription.transcribe")(
            function* (recording, part) {
              const sound = yield* soundIn(recording);
              const texts: Array<string> = [];
              const until = Math.min(part?.end ?? Infinity, sound?.seconds ?? 0);
              let from = part?.start ?? 0;

              while (sound !== null && from < until) {
                const to = Math.min(until, from + partLasts);
                const answer = yield* hear(yield* sound.between(from, to), to === until);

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
