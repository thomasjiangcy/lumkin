import { Query } from "@effect/ui";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { ThreadEvent } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";

const Missing = Schema.TaggedStruct("Missing", {});

export class ReadMessage extends Query.Service<ReadMessage>()("thread/ReadMessage", {
  args: { eventId: Id },
  success: ThreadEvent,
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
