import { Deferred, Effect, Ref, Semaphore } from "effect";

export const control = Effect.gen(function* () {
  const oneAtATime = yield* Semaphore.make(1);
  const wanted = yield* Ref.make(yield* Deferred.make<void>());
  let isTaken = false;
  let wasTaken = false;

  return {
    isTaken: () => isTaken,
    wasTaken: () => wasTaken,
    unlessTaken: <A, E, R, B>(work: Effect.Effect<A, E, R>, instead: Effect.Effect<B>) =>
      Effect.gen(function* () {
        const taken = yield* Ref.get(wanted);

        return (yield* Deferred.isDone(taken))
          ? yield* instead
          : yield* Effect.raceFirst(
              oneAtATime.withPermit(work),
              Effect.andThen(Deferred.await(taken), instead),
            );
      }),
    takeOver: <A, E, R>(then: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        yield* Deferred.succeed(yield* Ref.get(wanted), undefined);

        return yield* oneAtATime.withPermit(
          Effect.andThen(
            Effect.sync(() => {
              isTaken = true;
              wasTaken = true;
            }),
            then,
          ),
        );
      }),
    handBack: <A, E, R>(then: Effect.Effect<A, E, R>) =>
      oneAtATime.withPermit(
        Effect.suspend(() => {
          if (!isTaken) {
            return Effect.succeed(null);
          }
          isTaken = false;

          return Effect.tap(then, () =>
            Effect.flatMap(Deferred.make<void>(), (next) => Ref.set(wanted, next)),
          );
        }),
      ),
  };
});

export type Control = Effect.Success<typeof control>;
