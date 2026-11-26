import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

/** A new, empty conversation. Returns its id. */
export const startConversation = Effect.fn("conversations.start")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`insert into conversations (created_at) values (${createdAt}) returning id`,
  });

  const { id } = yield* insert(undefined);

  return id;
});
