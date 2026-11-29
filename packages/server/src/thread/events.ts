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
  readonly threadId: number;
}> {}

/** Checks the claim in the same statement, so it cannot be lost in between. */
export const appendEvent = Effect.fn("events.append")(function* (
  { id, threadId }: Claim,
  event: NewEvent,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOneOption({
    Request: NewEvent,
    Result: Event,
    execute: ({ type, data }) => sql`
      insert into events (thread_id, type, data, created_at)
      select thread_id, ${type}, ${data}, ${createdAt} from claims where id = ${id}
      returning id, thread_id as threadId, type, data, created_at as createdAt
    `,
  });

  return yield* Option.match(yield* insert(event), {
    onNone: () => new ClaimLost({ threadId }),
    onSome: Effect.succeed,
  });
});

/** In the order they happened. Only those after the event with the id `after`, if given. */
export const readEvents = Effect.fn("events.read")(function* (threadId: number, after = 0) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      select id, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} and id > ${after} order by id
    `,
  });

  return yield* find(threadId);
});
