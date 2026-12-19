import { Query } from "@effect/ui";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { PlainEvent } from "@lumkin/api/events.ts";

const Missing = Schema.TaggedStruct("Missing", {});

export class ReadMessage extends Query.Service<ReadMessage>()("thread/ReadMessage", {
  args: { eventId: Schema.Int },
  success: PlainEvent,
  error: Missing,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ eventId }) =>
        Effect.mapError(lumkin.threads.message({ params: { id: "main", eventId } }), () =>
          Missing.make({}),
        );
    }),
  );
}
