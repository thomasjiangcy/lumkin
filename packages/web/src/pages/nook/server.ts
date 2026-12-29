import { Context, Effect, Layer, PubSub, Stream } from "effect";
import type { Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import type { LiveNook, NookCall } from "@lumkin/api/nooks.ts";

import { keepConnected } from "#queries/keep-connected.ts";
import { words } from "#words.ts";
import { isInTelegram } from "./telegram.ts";

type Found = typeof LiveNook.Type | null;
type Answer =
  | { readonly value: Schema.Json }
  | { readonly refused: string; readonly field?: string | undefined };

const signIn = Effect.sync(() =>
  location.replace(
    isInTelegram()
      ? `/telegram${location.pathname}${location.search}`
      : `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`,
  ),
).pipe(Effect.andThen(Effect.never));

export class NookServer extends Context.Service<
  NookServer,
  {
    readonly find: (id: string) => Stream.Stream<Found>;
    readonly changes: (id: string) => Stream.Stream<Found>;
    readonly call: (id: string, call: typeof NookCall.Type) => Effect.Effect<Answer>;
    readonly broke: (id: string, message: string) => Effect.Effect<void>;
  }
>()("web/NookServer") {
  static readonly layer = Layer.effect(
    NookServer,
    Effect.gen(function* () {
      const { nooks } = yield* HttpApiClient.make(LumkinApi);
      const older = yield* PubSub.unbounded<void>();

      const live = (id: string) =>
        nooks.live({ params: { id } }).pipe(
          Effect.catchTag("NotFound", () => Effect.succeed(null)),
          Effect.catchTag("Unauthorized", () => signIn),
        );

      return {
        find: (id) =>
          Stream.fromEffect(live(id)).pipe(
            Stream.catchCause(() => Stream.empty),
            keepConnected,
            Stream.take(1),
          ),
        changes: (id) =>
          Stream.unwrap(nooks.changes({ params: { id } })).pipe(
            Stream.merge(Stream.fromPubSub(older)),
            Stream.mapEffect(() => live(id)),
            Stream.catchTags({
              Unauthorized: () => Stream.fromEffect(signIn),
              NotFound: () => Stream.concat(Stream.make(null), Stream.never),
            }),
            Stream.catchCause(() => Stream.empty),
            keepConnected,
          ),
        call: (id, payload) =>
          nooks.call({ params: { id }, payload }).pipe(
            Effect.map(({ value }) => ({ value })),
            Effect.catchTags({
              NookRefused: ({ message, field }) =>
                Effect.succeed({ refused: message, field: field ?? undefined }),
              NotFound: () => Effect.succeed({ refused: words.nookPageGone }),
              Forbidden: () => Effect.succeed({ refused: words.nookPageOnlySees }),
              Conflict: () =>
                Effect.as(PubSub.publish(older, undefined), { refused: words.nookPageNewer }),
              Unauthorized: () => signIn,
            }),
            Effect.catchCause(() => Effect.succeed({ refused: words.nookPageNoAnswer })),
          ),
        broke: (id, message) =>
          Effect.ignoreCause(nooks.broke({ params: { id }, payload: { message } })),
      };
    }),
  );
}
