import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

export const messageAnswered = Effect.fn("threads.messageAnswered")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id, written: Schema.Int }),
    execute: (thread) => sql`
      select id, data ->> 'automationId' is null and data ->> 'forwardedFrom' is null as written
      from events where thread_id = ${thread} and type = 'input' order by seq desc limit 1
    `,
  });

  return Option.map(
    Option.filter(yield* find(threadId), ({ written }) => written === 1),
    ({ id }) => id,
  );
});
