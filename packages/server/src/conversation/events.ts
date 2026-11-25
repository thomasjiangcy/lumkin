import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Claim } from "./claims.ts";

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
  type: Schema.String,
  data: Schema.fromJsonString(Schema.Json),
});

export class ClaimLost extends Data.TaggedError("ClaimLost")<{
  readonly conversationId: number;
}> {}

/** Checks the claim in the same statement, so it cannot be lost in between. */
export const appendEvent = Effect.fn("events.append")(function* (
  { id, conversationId }: Claim,
  event: typeof NewEvent.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOneOption({
    Request: NewEvent,
    Result: Event,
    execute: ({ type, data }) => sql`
      insert into events (conversation_id, type, data, created_at)
      select conversation_id, ${type}, ${data}, ${createdAt} from claims where id = ${id}
      returning id, conversation_id as conversationId, type, data, created_at as createdAt
    `,
  });

  return yield* Option.match(yield* insert(event), {
    onNone: () => new ClaimLost({ conversationId }),
    onSome: Effect.succeed,
  });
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
