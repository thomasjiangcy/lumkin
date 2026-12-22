import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

const Sent = Schema.Struct({ threadId: Id, id: Id, createdAt: Schema.Int });

export const findSent = Effect.fn("idempotencyKeys.find")(function* (key: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Sent,
    execute: (key) => sql`
      select thread_id as threadId, queue_id as id, created_at as createdAt
      from idempotency_keys where key = ${key}
    `,
  });

  return yield* find(key);
});

export const recordSent = Effect.fn("idempotencyKeys.record")(function* (
  key: string,
  sent: typeof Sent.Type,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into idempotency_keys ${sql.insert({
    key,
    thread_id: sent.threadId,
    queue_id: sent.id,
    created_at: sent.createdAt,
  })}`;
});
