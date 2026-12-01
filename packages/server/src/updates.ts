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
    /** Each update sent from when this runs, until `end`, or until the session listening ends. */
    readonly listen: (session: string) => Effect.Effect<Stream.Stream<Sent>, never, Scope.Scope>;
    /** Ends the streams the session is listening on, so that it doesn't hear what it can't read. */
    readonly endFor: (session: string) => Effect.Effect<void>;
    /** Ends every stream from `listen`, now and later. */
    readonly end: Effect.Effect<void>;
  }
>()("lumkin/Updates") {}

/** Tells the listeners in this process. */
export const toListeners = Layer.effect(
  Updates,
  Effect.gen(function* () {
    const sent = yield* PubSub.unbounded<Sent>();
    const sessionsEnded = yield* PubSub.unbounded<string>();
    const ended = yield* Deferred.make<void>();

    return {
      send: (update) => Effect.asVoid(PubSub.publish(sent, update)),
      listen: (session) =>
        Effect.gen(function* () {
          // Both subscribed before the stream is handed back, so it misses neither.
          const updates = yield* PubSub.subscribe(sent);
          const endings = yield* PubSub.subscribe(sessionsEnded);
          const sessionEnded = Stream.fromSubscription(endings).pipe(
            Stream.filter((ending) => ending === session),
            Stream.runHead,
          );
          // Interrupted, not halted, so that a stream waiting for its next update ends too.
          return Stream.fromSubscription(updates).pipe(
            Stream.interruptWhen(Deferred.await(ended)),
            Stream.interruptWhen(sessionEnded),
          );
        }),
      endFor: (session) => Effect.asVoid(PubSub.publish(sessionsEnded, session)),
      end: Effect.asVoid(Deferred.succeed(ended, undefined)),
    };
  }),
);
