import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

const Kind = Schema.Literals(["main", "private", "shared"]);

export type Kind = typeof Kind.Type;

export const kindOf = Effect.fn("threads.kindOf")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ kind: Kind }),
    execute: (id) => sql`
      select case
        when threads.main = 1 or parent.main = 1 then 'main'
        when external_threads.audience = 'private' then 'private'
        else 'shared'
      end as kind
      from threads
      left join events on events.id = threads.parent_event_id
      left join threads as parent on parent.id = events.thread_id
      left join external_threads on external_threads.thread_id = threads.id
      where threads.id = ${id}
    `,
  });

  return (yield* find(threadId)).kind;
});
