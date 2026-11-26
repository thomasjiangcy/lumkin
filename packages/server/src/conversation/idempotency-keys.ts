import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

/**
 * Sent in an `Idempotency-Key` header, so that sending a message again, say after a lost
 * response, doesn't add it twice. One per message, across every conversation.
 */
export const IdempotencyKey = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255));

const Sent = Schema.Struct({ conversationId: Schema.Int, id: Schema.Int, createdAt: Schema.Int });

/** The message first sent with this key, if any. */
export const findSent = Effect.fn("idempotencyKeys.find")(function* (key: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Sent,
    execute: (key) => sql`
      select conversation_id as conversationId, inbox_id as id, created_at as createdAt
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
    conversation_id: sent.conversationId,
    inbox_id: sent.id,
    created_at: sent.createdAt,
  })}`;
});
