import { Context, Deferred, Effect, Layer, Ref } from "effect";

export class Wakeup extends Context.Service<
  Wakeup,
  {
    readonly wake: Effect.Effect<void>;
    readonly nextWake: Effect.Effect<Effect.Effect<void>>;
  }
>()("lumkin/Wakeup") {}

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
