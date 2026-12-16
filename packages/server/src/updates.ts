import { Context, Deferred, Effect, Layer, PubSub, type Scope, Stream } from "effect";

import type { Update } from "@lumkin/api";

export type Sent = Exclude<typeof Update.Type, { readonly type: "listening" }>;

export class Updates extends Context.Service<
  Updates,
  {
    readonly send: (update: Sent) => Effect.Effect<void>;
    readonly listen: (session: string) => Effect.Effect<Stream.Stream<Sent>, never, Scope.Scope>;
    readonly endFor: (session: string) => Effect.Effect<void>;
    readonly end: Effect.Effect<void>;
  }
>()("lumkin/Updates") {}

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
          const updates = yield* PubSub.subscribe(sent);
          const endings = yield* PubSub.subscribe(sessionsEnded);
          const sessionEnded = Stream.fromSubscription(endings).pipe(
            Stream.filter((ending) => ending === session),
            Stream.runHead,
          );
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
