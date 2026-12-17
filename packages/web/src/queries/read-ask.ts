import { Query } from "@effect/ui";
import { Effect, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { Ask, LumkinApi } from "@lumkin/api";

export const OpenAsk = Schema.NullOr(
  Schema.Struct({ thread: Schema.Int, asks: Schema.NonEmptyArray(Ask) }),
);

export class ReadAsk extends Query.StreamService<ReadAsk>()("asks/ReadAsk", {
  args: { id: Schema.Int },
  success: OpenAsk,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ id }) =>
        Stream.unwrap(lumkin.updates.listen()).pipe(
          Stream.mapEffect(() =>
            lumkin.threads
              .ask({ params: { id } })
              .pipe(Effect.catchTag("NotFound", () => Effect.succeed(null))),
          ),
          Stream.catchTag("Unauthorized", () =>
            Stream.fromEffect(
              Effect.sync(() =>
                location.replace(`/sign-in?next=${encodeURIComponent(`/asks/${id}`)}`),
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
