import { Query } from "@effect/ui";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Content } from "@lumkin/api/content.ts";

import { ThreadId } from "./read-thread.ts";

const Unavailable = Schema.TaggedStruct("Unavailable", {});

export class ReadOutput extends Query.Service<ReadOutput>()("thread/ReadOutput", {
  args: { thread: ThreadId, eventId: Schema.Int },
  success: Schema.Struct({ content: Content }),
  error: Unavailable,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, eventId }) =>
        Effect.mapError(lumkin.threads.output({ params: { id: thread, eventId } }), () =>
          Unavailable.make({}),
        );
    }),
  );
}
