import { Context, Effect, Layer, Option, Stream, SubscriptionRef } from "effect";

import type { TranscriptionProblem as Problem } from "@lumkin/api/providers.ts";
import { Control } from "#control/control.ts";
import { clearShared, setShared, sharedSetting } from "#control/settings.ts";
import { Updates } from "#updates.ts";

export class TranscriptionProblem extends Context.Service<
  TranscriptionProblem,
  {
    readonly current: Effect.Effect<Option.Option<typeof Problem.Type>>;
    readonly became: (problem: typeof Problem.Type | null) => Effect.Effect<void>;
    readonly changes: Stream.Stream<void>;
  }
>()("lumkin/transcription/Problem") {
  static readonly layer = Layer.effect(
    TranscriptionProblem,
    Effect.gen(function* () {
      const control = yield* Control;
      const version = yield* SubscriptionRef.make(0);
      const current = sharedSetting("transcription.problem").pipe(
        Effect.provideService(Control, control),
        Effect.orDie,
      );

      return {
        current,
        became: Effect.fn("transcription.became")(function* (problem) {
          if (Option.getOrNull(yield* current) === problem) {
            return;
          }
          yield* (
            problem === null
              ? clearShared("transcription.problem")
              : setShared("transcription.problem", problem)
          ).pipe(Effect.provideService(Control, control), Effect.orDie);
          yield* SubscriptionRef.update(version, (n) => n + 1);
        }),
        changes: SubscriptionRef.changes(version).pipe(
          Stream.drop(1),
          Stream.map(() => undefined),
        ),
      };
    }),
  );
}

export const WatchProblem = Layer.effectDiscard(
  Effect.gen(function* () {
    const { changes } = yield* TranscriptionProblem;
    const { send } = yield* Updates;

    yield* changes.pipe(
      Stream.runForEach(() => send({ type: "connections-changed" })),
      Effect.forkScoped,
    );
  }),
);
