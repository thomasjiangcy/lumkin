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
import { Updates } from "#updates.ts";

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

// Checks the claim in the same statement, so it cannot be lost in between.
const insertEvent = Effect.fnUntraced(function* ({ id, threadId }: Claim, event: NewEvent) {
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

/** Tells whoever is listening that the thread has something new to read. */
export const threadChanged = (threadId: number) =>
  Effect.flatMap(Updates, ({ send }) => send({ type: "thread-changed", threadId }));

/**
 * Adds an event inside a transaction, without saying the thread changed: a listener told now would
 * read before the event is there. Whoever commits the transaction says so after.
 */
export const appendInTransaction = Effect.fn("events.append")(insertEvent);

/** Adds an event if the claim still holds, and says the thread changed. Not for a transaction. */
export const appendEvent = Effect.fn("events.append")(function* (claim: Claim, event: NewEvent) {
  const appended = yield* insertEvent(claim, event);

  yield* threadChanged(claim.threadId);

  return appended;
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

/**
 * What the model is told has happened in the thread. For a thread on a message in main, main's
 * events up to the end of the turn that message is in, then the thread's own, as one log in
 * order. For main, its events.
 */
export const readHistory = Effect.fn("events.readHistory")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      with parent as (
        select events.thread_id, events.id, threads.handed_off from threads
        join events on events.id = threads.parent_event_id
        where threads.id = ${id}
      ),
      -- Handed its message, it answers it, so it reads up to there. Otherwise, up to the end of the
      -- message's turn, with main's answer.
      cut as (
        select case when parent.handed_off = 1 then parent.id else (
          select min(events.id) from events
          where events.thread_id = parent.thread_id and events.type = ${turnFinished}
          and events.id > parent.id
        ) end as id from parent
      )
      select id, thread_id as threadId, type, data, created_at as createdAt from events
      where thread_id = (select thread_id from parent) and id <= (select id from cut)
      union all
      select id, thread_id as threadId, type, data, created_at as createdAt from events
      where thread_id = ${id}
      order by id
    `,
  });

  return yield* find(threadId);
});
