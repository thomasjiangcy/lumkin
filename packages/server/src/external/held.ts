import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

const Shown = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      part: Schema.Int,
      externalId: Schema.String,
      payload: Schema.NullOr(Schema.String),
    }),
  ),
);

export const heldHere = Effect.fn("external.heldHere")(function* (
  externalThreadId: string,
  since: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      id: Id,
      eventId: Id,
      toolCallId: Schema.String,
      turnEnded: Schema.BooleanFromBit,
      shown: Shown,
    }),
    execute: (id) => sql`
      select held_actions.id, events.id as eventId, held_actions.tool_call_id as toolCallId,
        exists (select 1 from events ended where ended.thread_id = events.thread_id
          and ended.type = 'turn-finished' and ended.seq > events.seq) as turnEnded,
        (select json_group_array(json_object(
            'part', part, 'externalId', external_id, 'payload', payload))
          from external_messages where event_id = events.id) as shown
      from external_threads
      join held_actions on held_actions.thread_id = external_threads.thread_id
      join events on events.thread_id = held_actions.thread_id
        and events.type = 'tool-finished' and events.data ->> 'held' = held_actions.id
      where external_threads.id = ${id} and events.created_at >= ${since}
        and not exists (select 1 from external_messages
          where event_id = events.id and edited_at is not null)
      order by events.seq
    `,
  });

  return yield* find(externalThreadId);
});
