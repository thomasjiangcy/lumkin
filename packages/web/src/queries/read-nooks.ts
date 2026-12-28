import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Nook } from "@lumkin/api/nooks.ts";

import { keepConnected } from "./keep-connected.ts";
import { Updates } from "./updates.ts";

const Nooks = Schema.NullOr(Schema.Array(Nook));

export class ReadNooks extends Query.StreamService<ReadNooks>()("nooks/ReadNooks", {
  args: {},
  success: Nooks,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { nooks } = yield* HttpApiClient.make(LumkinApi);
      const { listen } = yield* Updates;

      return () =>
        Stream.suspend(() => {
          let last: typeof Nooks.Type = null;

          return listen.pipe(
            Stream.filter(({ type }) => type === "listening" || type === "nook-changed"),
            Stream.mapEffect(() => nooks.list()),
            Stream.tap((read) =>
              Effect.sync(() => {
                last = read;
              }),
            ),
            Stream.catchTag("Unauthorized", () =>
              Stream.fromEffect(
                Effect.sync(() =>
                  location.replace(
                    `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`,
                  ),
                ),
              ).pipe(Stream.drain, Stream.concat(Stream.never)),
            ),
            Stream.catchCause(() => Stream.sync(() => last)),
            keepConnected,
          );
        });
    }),
  );
}
