import { Context, Deferred, Effect, Layer, type Scope } from "effect";

/**
 * Stops a thread's turn at once, wherever it is, even partway through a call to the model or a
 * tool. Only within this process, where the worker on the thread is.
 */
export class Stops extends Context.Service<
  Stops,
  {
    /** Does nothing unless a worker here is on the thread. */
    readonly stop: (threadId: number) => Effect.Effect<void>;
    /**
     * For the worker on a thread, while it is on it: waits for a `stop` of the thread. Only one
     * worker is on a thread at a time, since it holds the claim.
     */
    readonly whenStopped: (
      threadId: number,
    ) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>;
  }
>()("lumkin/Stops") {}

/** Stops the workers in this process. */
export const toWorkers = Layer.sync(Stops, () => {
  const working = new Map<number, Deferred.Deferred<void>>();

  return {
    stop: (threadId) => {
      const stopped = working.get(threadId);

      return stopped === undefined
        ? Effect.void
        : Effect.asVoid(Deferred.succeed(stopped, undefined));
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
