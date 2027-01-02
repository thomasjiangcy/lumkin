import { Query } from "@effect/ui";
import { Effect, Option, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { EarlierEvents, LumkinApi } from "@lumkin/api";

import { ThreadId } from "./read-thread.ts";

const Unavailable = Schema.TaggedStruct("Unavailable", {});

export class ReadEarlier extends Query.InfiniteService<ReadEarlier>()("thread/ReadEarlier", {
  args: { thread: ThreadId, before: Schema.Int, showSteps: Schema.Boolean },
  page: EarlierEvents,
  items: (page) => page.events,
  key: (event) => String(event.id),
  error: Unavailable,
  cursor: Schema.Int,
  next: ({ earlier }) => Option.fromNullOr(earlier),
  staleTime: "Infinity",
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, before, showSteps }, cursor) =>
        lumkin.threads
          .earlier({
            params: { id: thread },
            query: { before: Option.getOrElse(cursor, () => before), showSteps },
          })
          .pipe(Effect.mapError(() => Unavailable.make({})));
    }),
  );
}
