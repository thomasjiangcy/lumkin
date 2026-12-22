import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import {
  Answered,
  Compacted,
  Input,
  logged,
  ModelResponded,
  RunFailed,
  Sent,
  ToolFinished,
  ToolStarted,
  TurnFinished,
  turnFinished,
} from "@lumkin/api/events.ts";
import type { Claim } from "./claims.ts";
import { Updates } from "#updates.ts";

const kind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data: Schema.fromJsonString(data) });

const NewEvent = Schema.Union([
  kind("input", Input),
  kind("model-responded", ModelResponded),
  kind("tool-started", ToolStarted),
  kind("tool-finished", ToolFinished),
  kind("answered", Answered),
  kind("sent", Sent),
  kind("run-failed", RunFailed),
  kind(turnFinished, TurnFinished),
  kind("compacted", Compacted),
]);

export const Event = NewEvent.mapMembers(logged);

export type NewEvent = typeof NewEvent.Type;
export type Event = typeof Event.Type;

const textOf = (parts: ReadonlyArray<{ readonly type: string; readonly text?: string }>) =>
  parts
    .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
    .join("\n\n");

const project = Effect.fn("events.project")(function* (event: Event) {
  const sql = yield* SqlClient.SqlClient;

  switch (event.type) {
    case "input":
      yield* sql`insert into message_text ${sql.insert({
        event_id: event.id,
        thread_id: event.threadId,
        author_id: event.data.authorId,
        sent_at: event.data.receivedAt,
        text: textOf(event.data.content),
      })}`;
      break;
    case "model-responded":
    case "sent": {
      const about = event.type === "sent" ? event.data.event : undefined;
      const text = [textOf(event.data.content), about?.title, about?.place]
        .filter(Boolean)
        .join("\n");

      if (text !== "") {
        yield* sql`insert into message_text ${sql.insert({
          event_id: event.id,
          thread_id: event.threadId,
          author_id: null,
          sent_at: event.createdAt,
          text,
        })}`;
      }
      break;
    }
    case "tool-started":
      yield* sql`insert into tool_call ${sql.insert({
        id: event.data.toolCallId,
        thread_id: event.threadId,
        name: event.data.name,
        input: JSON.stringify(event.data.arguments),
        started_at: event.createdAt,
      })} on conflict do nothing`;
      break;
    case "tool-finished":
      yield* sql`
        update tool_call set
          result = ${textOf(event.data.content)},
          failed = ${event.data.isError ? 1 : 0},
          finished_at = ${event.createdAt}
        where thread_id = ${event.threadId} and id = ${event.data.toolCallId}
      `;
      break;
  }
});

export class ClaimLost extends Data.TaggedError("ClaimLost")<{
  readonly threadId: number;
}> {}

const insertAndProject = Effect.fnUntraced(function* ({ id, threadId }: Claim, event: NewEvent) {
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

  const appended = yield* Option.match(yield* insert(event), {
    onNone: () => new ClaimLost({ threadId }),
    onSome: Effect.succeed,
  });

  yield* project(appended);

  return appended;
});

const insertEvent = (claim: Claim, event: NewEvent) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(insertAndProject(claim, event)));

export const threadChanged = (threadId: number) =>
  Effect.flatMap(Updates, ({ send }) => send({ type: "thread-changed", threadId }));

export const appendInTransaction = Effect.fn("events.append")(insertEvent);

export const appendEvent = Effect.fn("events.append")(function* (claim: Claim, event: NewEvent) {
  const appended = yield* insertEvent(claim, event);

  yield* threadChanged(claim.threadId);

  return appended;
});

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

export const readTurns = Effect.fn("events.readTurns")(function* (
  threadId: number,
  {
    turns,
    before = Number.MAX_SAFE_INTEGER,
    reaching = Number.MAX_SAFE_INTEGER,
  }: { readonly turns: number; readonly before?: number; readonly reaching?: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      with finished as (
        select id from events where thread_id = ${id} and type = ${turnFinished} and id < ${before}
      ),
      cut as (
        select min(
          coalesce((select id from finished order by id desc limit 1 offset ${turns}), 0),
          coalesce((select max(id) from finished where id <= ${reaching}), 0)
        ) as id
      )
      select id, thread_id as threadId, type, data, created_at as createdAt
      from events
      where thread_id = ${id} and id < ${before} and id > (select id from cut) order by id
    `,
  });

  return yield* find(threadId);
});

export const firstEvent = Effect.fn("events.first")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.NullOr(Schema.Int) }),
    execute: (id) => sql`select min(id) as id from events where thread_id = ${id}`,
  });

  return (yield* find(threadId)).id;
});

export const readEvent = Effect.fn("events.readOne")(function* (eventId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      select id, thread_id as threadId, type, data, created_at as createdAt
      from events where id = ${id}
    `,
  });

  return yield* find(eventId);
});

export const lastEvent = Effect.fn("events.last")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      select id, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} order by id desc limit 1
    `,
  });

  return Option.getOrUndefined(yield* find(threadId));
});

export const latestAuthor = Effect.fn("events.latestAuthor")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ authorId: Schema.Int }),
    execute: (id) => sql`
      select json_extract(data, '$.authorId') as authorId from events
      where thread_id = ${id} and type = 'input' order by id desc limit 1
    `,
  });

  return Option.map(yield* find(threadId), ({ authorId }) => authorId);
});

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
