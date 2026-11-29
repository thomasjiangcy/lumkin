import { Context, Deferred, Effect, Layer, PubSub, type Scope, Stream } from "effect";

import type { Update } from "@lumkin/api";

/** An update something in the server sends. "listening" is the stream's own first word. */
export type Sent = Exclude<typeof Update.Type, { readonly type: "listening" }>;

/**
 * Lets whoever is listening know at once that there is something to read again, anywhere in the
 * app. Only within this process. An update says what to read, never what it now holds, so a
 * listener that reads everything when it starts listening, and then what each update names, misses
 * nothing.
 */
export class Updates extends Context.Service<
  Updates,
  {
    /** Call it once the change is committed, so that a listener finds it when it reads. */
    readonly send: (update: Sent) => Effect.Effect<void>;
    /** Each update sent from when this runs, until `end`. */
    readonly listen: Effect.Effect<Stream.Stream<Sent>, never, Scope.Scope>;
    /** Ends every stream from `listen`, now and later. */
    readonly end: Effect.Effect<void>;
  }
>()("lumkin/Updates") {}

/** Tells the listeners in this process. */
export const toListeners = Layer.effect(
  Updates,
  Effect.gen(function* () {
    const sent = yield* PubSub.unbounded<Sent>();
    const ended = yield* Deferred.make<void>();

    return {
      send: (update) => Effect.asVoid(PubSub.publish(sent, update)),
      listen: Effect.map(PubSub.subscribe(sent), (subscription) =>
        // Interrupted, not halted, so that a stream waiting for its next update ends too.
        Stream.interruptWhen(Stream.fromSubscription(subscription), Deferred.await(ended)),
      ),
      end: Effect.asVoid(Deferred.succeed(ended, undefined)),
    };
  }),
);
