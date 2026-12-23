import { Context, Deferred, Effect, Layer, type Scope } from "effect";

export class Stops extends Context.Service<
  Stops,
  {
    readonly stop: (threadId: string) => Effect.Effect<boolean>;
    readonly whenStopped: (
      threadId: string,
    ) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>;
  }
>()("lumkin/Stops") {}

export const toWorkers = Layer.sync(Stops, () => {
  const working = new Map<string, Deferred.Deferred<void>>();

  return {
    stop: (threadId) => {
      const stopped = working.get(threadId);

      return stopped === undefined
        ? Effect.succeed(false)
        : Effect.as(Deferred.succeed(stopped, undefined), true);
    },
    whenStopped: (threadId) =>
      Effect.acquireRelease(
        Effect.tap(Deferred.make<void>(), (stopped) =>
          Effect.sync(() => working.set(threadId, stopped)),
        ),
        (stopped) =>
          Effect.sync(() => {
            if (working.get(threadId) === stopped) {
              working.delete(threadId);
            }
          }),
      ).pipe(Effect.map(Deferred.await)),
  };
});
