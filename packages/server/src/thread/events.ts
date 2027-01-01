import { randomUUID } from "node:crypto";

import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import {
  Answered,
  Compacted,
  Deleted,
  Input,
  logged,
  ModelResponded,
  NookResult,
  Reacted,
  RunFailed,
  ScriptFailed,
  BrowserReturned,
  Sent,
  ToolFinished,
  ToolStarted,
  TurnFinished,
  turnFinished,
} from "@lumkin/api/events.ts";
import type { StoredFile } from "@lumkin/api/content.ts";
import { NotesFound, PinnedNotes } from "#notes/found.ts";
import { Told } from "#prompt/told.ts";
import type { Claim } from "./claims.ts";
import { withoutDeleted } from "./deleted.ts";
import { asSeen } from "./seen.ts";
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
  kind("nook-result", NookResult),
  kind("script-failed", ScriptFailed),
  kind("browser-returned", BrowserReturned),
  kind("reacted", Reacted),
  kind("deleted", Deleted),
  kind(turnFinished, TurnFinished),
  kind("compacted", Compacted),
  kind("instructions", Told),
  kind("pinned-notes", PinnedNotes),
  kind("notes-found", NotesFound),
]);

export const Event = NewEvent.mapMembers(logged);

export type NewEvent = typeof NewEvent.Type;
export type Event = typeof Event.Type;

type Part = {
  readonly type: string;
  readonly text?: string;
  readonly transcript?: (typeof StoredFile.Type)["transcript"];
};

const wordsOf = ({ type, text, transcript }: Part) =>
  type === "text" ? text : transcript !== undefined && "text" in transcript ? transcript.text : "";

export const wordsIn = (parts: ReadonlyArray<Part>) =>
  parts.flatMap((part) => wordsOf(part) || []).join("\n\n");

const project = Effect.fn("events.project")(function* (event: Event) {
  const sql = yield* SqlClient.SqlClient;

  switch (event.type) {
    case "input":
      yield* sql`insert into message_text ${sql.insert({
        event_id: event.id,
        seq: event.seq,
        thread_id: event.threadId,
        author_id: event.data.authorId,
        sent_at: event.data.receivedAt,
        text: wordsIn(event.data.content),
      })}`;
      break;
    case "model-responded":
    case "sent": {
      const about = event.type === "sent" ? event.data.event : undefined;
      const text = [wordsIn(event.data.content), about?.title, about?.place]
        .filter(Boolean)
        .join("\n");

      if (text !== "") {
        yield* sql`insert into message_text ${sql.insert({
          event_id: event.id,
          seq: event.seq,
          thread_id: event.threadId,
          author_id: null,
          sent_at: event.createdAt,
          text,
        })}`;
      }
      break;
    }
    case "deleted": {
      const { queueId } = event.data;

      yield* sql`
        delete from message_text where event_id in (
          select id from events where thread_id = ${event.threadId} and type = 'input'
            and ${queueId} in (data ->> 'queueId', data ->> 'corrects')
        )
      `;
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
          result = ${wordsIn(event.data.content)},
          failed = ${event.data.isError ? 1 : 0},
          finished_at = ${event.createdAt}
        where thread_id = ${event.threadId} and id = ${event.data.toolCallId}
      `;
      break;
  }
});

export class ClaimLost extends Data.TaggedError("ClaimLost")<{
  readonly threadId: string;
}> {}

export class UnreadableEvent extends Data.TaggedError("UnreadableEvent")<{
  readonly seq: number;
  readonly type: string;
}> {
  override get message() {
    return `Event ${this.seq}, a "${this.type}", can't be read.`;
  }
}

const checkedAtOnce = 500;

const insertAndProject = Effect.fnUntraced(function* ({ id, threadId }: Claim, event: NewEvent) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOneOption({
    Request: NewEvent,
    Result: Event,
    execute: ({ type, data }) => sql`
      insert into events (id, thread_id, type, data, created_at)
      select ${randomUUID()}, thread_id, ${type}, ${data}, ${createdAt} from claims where id = ${id}
      returning id, seq, thread_id as threadId, type, data, created_at as createdAt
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

export const threadChanged = (threadId: string) =>
  Effect.flatMap(Updates, ({ send }) => send({ type: "thread-changed", threadId }));

export const appendInTransaction = Effect.fn("events.append")(insertEvent);

export const appendEvent = Effect.fn("events.append")(function* (claim: Claim, event: NewEvent) {
  const appended = yield* insertEvent(claim, event);

  yield* threadChanged(claim.threadId);

  return appended;
});

export const readEvents = Effect.fn("events.read")(function* (threadId: string, after = 0) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} and seq > ${after} order by seq
    `,
  });

  return yield* find(threadId);
});

export const checkEvents = Effect.fn("events.check")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const decode = Schema.decodeUnknownEffect(Event);
  let after = 0;

  for (;;) {
    const events = yield* sql<{ readonly seq: number; readonly type: string }>`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where seq > ${after} order by seq limit ${checkedAtOnce}
    `;

    for (const event of events) {
      yield* Effect.mapError(decode(event), () => new UnreadableEvent(event));
      after = event.seq;
    }
    if (events.length < checkedAtOnce) {
      return;
    }
  }
});

export const readTurns = Effect.fn("events.readTurns")(function* (
  threadId: string,
  {
    turns,
    before = Number.MAX_SAFE_INTEGER,
    reaching = Number.MAX_SAFE_INTEGER,
  }: { readonly turns: number; readonly before?: number; readonly reaching?: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      with finished as (
        select seq from events where thread_id = ${id} and type = ${turnFinished} and seq < ${before}
      ),
      cut as (
        select min(
          coalesce((select seq from finished order by seq desc limit 1 offset ${turns}), 0),
          coalesce((select max(seq) from finished where seq <= ${reaching}), 0)
        ) as seq
      )
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events
      where thread_id = ${id} and seq < ${before} and seq > (select seq from cut) order by seq
    `,
  });

  return yield* find(threadId);
});

export const firstEvent = Effect.fn("events.first")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({ seq: Schema.NullOr(Schema.Int) }),
    execute: (id) => sql`select min(seq) as seq from events where thread_id = ${id}`,
  });

  return (yield* find(threadId)).seq;
});

export const readEvent = Effect.fn("events.readOne")(function* (eventId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where id = ${id}
    `,
  });

  return yield* find(eventId);
});

export const eventsSinceResponse = Effect.fn("events.sinceResponse")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} and seq >= coalesce(
        (select max(seq) from events where thread_id = ${id} and type = 'model-responded'), 0
      ) order by seq
    `,
  });

  return yield* find(threadId);
});

export const eventsThisTurn = Effect.fn("events.thisTurn")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} and seq >= coalesce(
        (select max(seq) from events where thread_id = ${id} and type = ${turnFinished}), 0
      ) order by seq
    `,
  });

  return yield* find(threadId);
});

export const unansweredInputs = Effect.fn("events.unansweredInputs")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} and type = 'input' and seq > coalesce(
        (select max(seq) from events where thread_id = ${id} and type = 'model-responded'), 0
      ) order by seq
    `,
  });

  return yield* find(threadId);
});

export const lastEvent = Effect.fn("events.last")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt
      from events where thread_id = ${id} order by seq desc limit 1
    `,
  });

  return Option.getOrUndefined(yield* find(threadId));
});

export const latestAuthor = Effect.fn("events.latestAuthor")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ authorId: Id }),
    execute: (id) => sql`
      select json_extract(data, '$.authorId') as authorId from events
      where thread_id = ${id} and type in ('input', 'reacted') order by seq desc limit 1
    `,
  });

  return Option.map(yield* find(threadId), ({ authorId }) => authorId);
});

const history = `
  parent as (
    select events.thread_id, events.seq, threads.handed_off from threads
    join events on events.id = threads.parent_event_id
    where threads.id = (select id from given)
  ),
  cut as (
    select case when parent.handed_off = 1 then parent.seq else (
      select min(events.seq) from events
      where events.thread_id = parent.thread_id and events.type = '${turnFinished}'
      and events.seq > parent.seq
    ) end as seq from parent
  ),
  history as (
    select seq, type, 0 as own from events
    where thread_id = (select thread_id from parent) and seq <= (select seq from cut)
    union all
    select seq, type, 1 as own from events where thread_id = (select id from given)
  )`;

export const readHistory = Effect.fn("events.readHistory")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      with given as (select ${id} as id), ${sql.literal(history)}
      select events.id, events.seq, thread_id as threadId, events.type, data,
        created_at as createdAt
      from history join events on events.seq = history.seq
      order by own, history.seq
    `,
  });

  return asSeen(withoutDeleted(yield* find(threadId)));
});

export const readUnsummarised = Effect.fn("events.readUnsummarised")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Event,
    execute: (id) => sql`
      with given as (select ${id} as id), ${sql.literal(history)},
      summarised as (
        select coalesce((
          select data ->> 'upTo' from history join events on events.seq = history.seq
          where history.type = 'compacted' order by own desc, history.seq desc limit 1
        ), 0) as up_to
      ),
      still_needed as (
        select min(seq) as seq from history where own = 1
        union select seq from parent
        union select max(seq) from history
          where type = 'input' and seq <= (select seq from parent)
        union select max(seq) from history
          where type = 'instructions' and seq <= (select up_to from summarised)
        union select max(history.seq) from history join events on events.seq = history.seq
          where history.type = 'instructions' and data ->> 'timeZone' is not null
            and history.seq <= (select up_to from summarised)
      )
      select events.id, events.seq, thread_id as threadId, events.type, data,
        created_at as createdAt
      from history join events on events.seq = history.seq
      where history.seq > (select up_to from summarised)
        or history.seq in (select seq from still_needed where seq is not null)
      order by own, history.seq
    `,
  });

  return asSeen(withoutDeleted(yield* find(threadId)));
});
