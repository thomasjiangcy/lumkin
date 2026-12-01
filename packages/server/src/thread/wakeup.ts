import { Context, Deferred, Effect, Layer, Ref } from "effect";

/**
 * Lets an idle worker start at once when a message arrives, instead of at its next look. Only
 * within this process. Workers still look at least once a minute, so a missed wake-up only adds a delay.
 */
export class Wakeup extends Context.Service<
  Wakeup,
  {
    /** Wakes every worker waiting on `nextWake`. */
    readonly wake: Effect.Effect<void>;
    /**
     * Waits for the first `wake` after this runs. A worker takes it before looking at the queue,
     * so that a message added while it looks still wakes it.
     */
    readonly nextWake: Effect.Effect<Effect.Effect<void>>;
  }
>()("lumkin/Wakeup") {}

/** Wakes the workers in this process. */
export const inProcess = Layer.effect(
  Wakeup,
  Effect.gen(function* () {
    const next = yield* Ref.make(yield* Deferred.make<void>());

    return {
      wake: Effect.flatMap(Deferred.make<void>(), (replacement) =>
        Effect.flatMap(Ref.getAndSet(next, replacement), (woken) =>
          Deferred.succeed(woken, undefined),
        ),
      ),
      nextWake: Effect.map(Ref.get(next), Deferred.await),
    };
  }),
);
