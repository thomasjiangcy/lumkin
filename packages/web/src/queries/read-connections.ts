import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Connection, LumkinApi } from "@lumkin/api";

import { keepConnected } from "./keep-connected.ts";

export class ReadConnections extends Query.StreamService<ReadConnections>()(
  "connections/ReadConnections",
  { args: {}, success: Schema.Array(Connection) },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Stream.unwrap(lumkin.updates.listen()).pipe(
          Stream.mapEffect(() => lumkin.connections.list()),
          Stream.catchTag("Unauthorized", () =>
            Stream.fromEffect(Effect.sync(() => location.replace("/sign-in"))).pipe(
              Stream.drain,
              Stream.concat(Stream.never),
            ),
          ),
          Stream.catchCause(() => Stream.empty),
          keepConnected,
        );
    }),
  );
}
