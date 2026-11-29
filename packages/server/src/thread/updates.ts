import { Context, Deferred, Effect, Layer, PubSub, type Scope, Stream } from "effect";

/**
 * Lets whoever is listening know at once that a thread has something new to read: an event, or a
 * change in the inputs waiting. Only within this process. It says which thread, not what changed,
 * so a listener that reads the thread when it starts listening, and after each one, misses nothing.
 */
export class Updates extends Context.Service<
  Updates,
  {
    /** Call it once the change is committed, so that a listener finds it when it reads. */
    readonly changed: (threadId: number) => Effect.Effect<void>;
    /** The id of each thread that changes from when this runs, until `end`. */
    readonly listen: Effect.Effect<Stream.Stream<number>, never, Scope.Scope>;
    /** Ends every stream from `listen`, now and later. */
    readonly end: Effect.Effect<void>;
  }
>()("lumkin/Updates") {}

/** Tells the listeners in this process. */
export const toListeners = Layer.effect(
  Updates,
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<number>();
    const ended = yield* Deferred.make<void>();

    return {
      changed: (threadId) => Effect.asVoid(PubSub.publish(changes, threadId)),
      listen: Effect.map(PubSub.subscribe(changes), (subscription) =>
        Stream.interruptWhen(Stream.fromSubscription(subscription), Deferred.await(ended)),
      ),
      end: Effect.asVoid(Deferred.succeed(ended, undefined)),
    };
  }),
);
