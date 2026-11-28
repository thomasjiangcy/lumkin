import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import {
  Compacted,
  Input,
  logged,
  ModelResponded,
  ToolFinished,
  ToolStarted,
  TurnFinished,
  turnFinished,
} from "@lumkin/api/events.ts";
import type { Claim } from "./claims.ts";

// Stored as JSON text.
const kind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data: Schema.fromJsonString(data) });

const NewEvent = Schema.Union([
  kind("input", Input),
  kind("model-responded", ModelResponded),
  kind("tool-started", ToolStarted),
  kind("tool-finished", ToolFinished),
  kind(turnFinished, TurnFinished),
  kind("compacted", Compacted),
]);

export const Event = NewEvent.mapMembers(logged);

export type NewEvent = typeof NewEvent.Type;
export type Event = typeof Event.Type;

export class ClaimLost extends Data.TaggedError("ClaimLost")<{
  readonly conversationId: number;
}> {}

/** Checks the claim in the same statement, so it cannot be lost in between. */
export const appendEvent = Effect.fn("events.append")(function* (
  { id, conversationId }: Claim,
  event: NewEvent,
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
