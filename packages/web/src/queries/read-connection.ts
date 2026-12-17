import { Query } from "@effect/ui";
import { Effect, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { ConnectionState, Linkable, LumkinApi } from "@lumkin/api";

export class ReadConnection extends Query.StreamService<ReadConnection>()(
  "connect/ReadConnection",
  { args: { name: Linkable }, success: ConnectionState },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ name }) =>
        Stream.unwrap(lumkin.updates.listen()).pipe(
          Stream.filter(({ type }) => type === "listening" || type === "connections-changed"),
          Stream.mapEffect(() => lumkin.connections.state({ params: { name } })),
          Stream.catchTag("Unauthorized", () =>
            Stream.fromEffect(
              Effect.sync(() =>
                location.replace(`/sign-in?next=${encodeURIComponent(`/connect/${name}`)}`),
              ),
            ).pipe(Stream.drain, Stream.concat(Stream.never)),
          ),
          Stream.catchCause(() => Stream.empty),
          Stream.concat(Stream.drain(Stream.fromEffect(Effect.sleep("2 seconds")))),
          Stream.forever,
        );
    }),
  );
}
