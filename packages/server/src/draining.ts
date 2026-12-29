import { Context, Duration, Effect, Latch, Option } from "effect";

const forAnswers = Duration.seconds(5);
const longest = Duration.minutes(5);

const counting = () => {
  const none = Latch.makeUnsafe(true);
  let running = 0;

  return {
    none: none.await,
    any: () => running > 0,
    during: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          running++;
          none.closeUnsafe();
        }),
        () => effect,
        () =>
          Effect.sync(() => {
            running--;
            if (running === 0) {
              none.openUnsafe();
            }
          }),
      ),
  };
};

export const makeDraining = () => {
  const steps = counting();
  const unrepeatable = counting();
  let begun = false;

  return {
    begun: Effect.sync(() => begun),
    step: steps.during,
    mustFinish: <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.suspend(() => (begun ? Effect.never : unrepeatable.during(effect))),
    drain: Effect.gen(function* () {
      begun = true;

      if (!steps.any() && !unrepeatable.any()) {
        return;
      }
      yield* Effect.logInfo("Finishing what can't be cut off before stopping");

      const finished = yield* Effect.raceFirst(steps.none, Effect.sleep(forAnswers)).pipe(
        Effect.andThen(unrepeatable.none),
        Effect.timeoutOption(longest),
      );

      if (Option.isNone(finished)) {
        yield* Effect.logWarning(
          `Stopping anyway: something was still running after ${Duration.format(longest)}`,
        );
      }
    }).pipe(Effect.withSpan("lumkin.drain")),
  };
};

export const Draining = Context.Reference("lumkin/Draining", { defaultValue: makeDraining });
