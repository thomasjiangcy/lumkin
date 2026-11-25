import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

/** Events up to this one belong to the same turn. The next input starts another. */
export const turnFinished = "turn-finished";

export const Event = Schema.Struct({
  id: Schema.Int,
  conversationId: Schema.Int,
  type: Schema.String,
  data: Schema.fromJsonString(Schema.Json),
  createdAt: Schema.Int,
});

const NewEvent = Schema.Struct({
  conversationId: Schema.Int,
  type: Schema.String,
  data: Schema.fromJsonString(Schema.Json),
});

export const appendEvent = Effect.fn("events.append")(function* (event: typeof NewEvent.Type) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: NewEvent,
    Result: Event,
    execute: ({ conversationId, type, data }) => sql`
      insert into events ${sql.insert({
        conversation_id: conversationId,
        type,
        data,
        created_at: createdAt,
      })}
      returning id, conversation_id as conversationId, type, data, created_at as createdAt
    `,
  });

  return yield* insert(event);
});

/** In the order they happened. */
export const readEvents = Effect.fn("events.read")(function* (conversationId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      select id, conversation_id as conversationId, type, data, created_at as createdAt
      from events where conversation_id = ${id} order by id
    `,
  });

  return yield* find(conversationId);
});
