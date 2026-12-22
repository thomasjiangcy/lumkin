import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { ModelFailure, turnFinished, UpcomingEvent } from "@lumkin/api/events.ts";
import { startThread } from "#thread/threads.ts";

export type Audience = "private" | "shared";

export const findThread = Effect.fn("external.findThread")(function* (
  provider: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ id: Schema.Int, threadId: Schema.Int }),
    execute: (id) => sql`
      select id, thread_id as threadId from external_threads
      where provider = ${provider} and external_id = ${id}
    `,
  });

  return yield* find(externalId);
});

export const threadFor = Effect.fn("external.threadFor")(function* (
  provider: string,
  externalId: string,
  audience: Audience,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (threadId) => sql`
      insert into external_threads ${sql.insert({
        provider,
        external_id: externalId,
        audience,
        thread_id: threadId,
        created_at: createdAt,
      })} returning id
    `,
  });
  const found = yield* findThread(provider, externalId);

  if (Option.isSome(found)) {
    return found.value;
  }

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const threadId = yield* startThread();
      const { id } = yield* insert(threadId);

      return { id, threadId };
    }),
  );
});

export const recordReceived = Effect.fn("external.recordReceived")(function* (message: {
  readonly externalThreadId: number;
  readonly externalId: string;
  readonly queueId?: number;
  readonly payload: unknown;
}) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into external_messages ${sql.insert({
      external_thread_id: message.externalThreadId,
      external_id: message.externalId,
      direction: "in",
      queue_id: message.queueId ?? null,
      payload: JSON.stringify(message.payload),
      created_at: createdAt,
    })} on conflict (external_thread_id, external_id)
    do update set queue_id = coalesce(external_messages.queue_id, excluded.queue_id)
  `;
});

export const unpassed = Effect.fn("external.unpassed")(function* (
  externalThreadId: number,
  limit: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int, payload: Schema.String }),
    execute: (id) => sql`
      select id, payload from (
        select id, payload from external_messages
        where external_thread_id = ${id} and direction = 'in'
          and id > coalesce((select max(id) from external_messages
            where external_thread_id = ${id} and queue_id is not null), 0)
        order by id desc limit ${limit}
      ) order by id
    `,
  });

  return yield* find(externalThreadId);
});

export const wasPassed = Effect.fn("external.wasPassed")(function* (
  externalThreadId: number,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from external_messages
    where external_thread_id = ${externalThreadId} and external_id = ${externalId}
      and (direction = 'out' or queue_id is not null)
  `;

  return found.length > 0;
});

export const recordSent = Effect.fn("external.recordSent")(function* (message: {
  readonly externalThreadId: number;
  readonly externalId: string;
  readonly eventId: number;
  readonly part: number;
  readonly payload?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into external_messages ${sql.insert({
      external_thread_id: message.externalThreadId,
      external_id: message.externalId,
      direction: "out",
      event_id: message.eventId,
      part: message.part,
      payload: message.payload ?? null,
      created_at: createdAt,
    })} on conflict do nothing
  `;
});

export const sentFor = Effect.fn("external.sentFor")(function* (eventId: number) {
  const sql = yield* SqlClient.SqlClient;
  const sent = yield* sql`select 1 from external_messages where event_id = ${eventId}`;

  return sent.length > 0;
});

export const answeredCards = Effect.fn("external.answeredCards")(function* (
  externalThreadId: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({
      id: Schema.Int,
      externalId: Schema.String,
      payload: Schema.String,
      accepted: Schema.BooleanFromBit,
    }),
    execute: (id) => sql`
      select sent.id, sent.external_id as externalId, sent.payload,
        coalesce(json_extract(answered.data, '$.answer'), asks.answer) = 'connected' as accepted
      from external_messages sent
      join events started on started.id = sent.event_id and started.type = 'tool-started'
      left join asks on asks.thread_id = started.thread_id
        and asks.tool_call_id = json_extract(started.data, '$.toolCallId')
      left join events answered on answered.thread_id = started.thread_id
        and answered.type = 'answered'
        and json_extract(answered.data, '$.toolCallId') = json_extract(started.data, '$.toolCallId')
      where sent.external_thread_id = ${id} and sent.direction = 'out'
        and sent.payload is not null and sent.edited_at is null
        and (answered.id is not null or asks.answer is not null)
      order by sent.id
    `,
  });

  return yield* find(externalThreadId);
});

export const recordEdited = Effect.fn("external.recordEdited")(function* (id: number) {
  const sql = yield* SqlClient.SqlClient;
  const editedAt = yield* Clock.currentTimeMillis;

  yield* sql`update external_messages set edited_at = ${editedAt} where id = ${id}`;
});

export const setBlocked = Effect.fn("external.setBlocked")(function* (
  provider: string,
  externalId: string,
  blocked: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  const blockedAt = blocked ? yield* Clock.currentTimeMillis : null;
  const update = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (id) => sql`
      update external_threads set blocked_at = ${blockedAt}
      where provider = ${provider} and external_id = ${id}
      returning thread_id as threadId
    `,
  });

  return Option.map(yield* update(externalId), ({ threadId }) => threadId);
});

export const linkedThreads = Effect.fn("external.linkedThreads")(function* (provider: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.String,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (provider) => sql`
      select thread_id as threadId from external_threads
      where provider = ${provider} and blocked_at is null
    `,
  });

  return (yield* find(provider)).map(({ threadId }) => threadId);
});

const Linked = Schema.Struct({
  id: Schema.Int,
  externalId: Schema.String,
  audience: Schema.Literals(["private", "shared"]),
  working: Schema.Int,
  asking: Schema.Int,
});

export const linkedState = Effect.fn("external.linkedState")(function* (
  provider: string,
  threadId: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Linked,
    execute: (id) => sql`
      select id, external_id as externalId, audience,
        exists (select 1 from queue where queue.thread_id = ${id})
          or coalesce((select type from events where events.thread_id = ${id}
            order by events.id desc limit 1) <> ${turnFinished}, 0) as working,
        exists (select 1 from asks where asks.thread_id = ${id} and answer is null) as asking
      from external_threads
      where provider = ${provider} and thread_id = ${id} and blocked_at is null
    `,
  });

  return Option.map(yield* find(threadId), ({ working, asking, ...linked }) => ({
    ...linked,
    working: working === 1,
    asking: asking === 1,
  }));
});

export const askedBefore = Effect.fn("external.askedBefore")(function* (
  externalThreadId: number,
  eventId: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ externalId: Schema.String, title: Schema.NullOr(Schema.String) }),
    execute: (id) => sql`
      select received.external_id as externalId,
        json_extract(received.payload, '$.chat.title') as title
      from external_threads
      join events on events.thread_id = external_threads.thread_id
      join external_messages received on received.external_thread_id = external_threads.id
        and received.direction = 'in'
        and received.queue_id = json_extract(events.data, '$.queueId')
      where external_threads.id = ${id} and events.type = 'input' and events.id < ${eventId}
      order by events.id desc limit 1
    `,
  });

  return yield* find(externalThreadId);
});

const Texts = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) })),
);

const Failure = Schema.fromJsonString(ModelFailure);
const About = Schema.fromJsonString(UpcomingEvent);

export const unsentReplies = Effect.fn("external.unsentReplies")(function* (
  externalThreadId: number,
  since: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({
      eventId: Schema.Int,
      kind: Schema.Literals(["reply", "failed"]),
      name: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Texts),
      why: Schema.NullOr(Failure),
      about: Schema.NullOr(About),
      sent: Schema.Int,
    }),
    execute: (id) => sql`
      select events.id as eventId, 'reply' as kind,
        case when events.type = 'sent' then coalesce(json_extract(events.data, '$.name'), '') end as name,
        json_extract(events.data, '$.content') as content, null as why,
        json_extract(events.data, '$.event') as about,
        (select count(*) from external_messages
          where external_messages.event_id = events.id) as sent
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.created_at >= ${since}
        and (events.type = 'sent' or (events.type = 'model-responded'
          and json_extract(events.data, '$.stopReason') = 'stop'))
        and events.id >= coalesce((select max(event_id) from external_messages
          where external_thread_id = ${id}), 0)
      union all
      select events.id, 'failed', null, null,
        (select json_extract(responded.data, '$.error')
          from events responded
          where responded.thread_id = events.thread_id and responded.type = 'model-responded'
            and responded.id < events.id
            and responded.id > coalesce((select max(input.id) from events input
              where input.thread_id = events.thread_id and input.type = 'input'
                and input.id < events.id), 0)
          order by responded.id desc limit 1),
        null,
        (select count(*) from external_messages
          where external_messages.event_id = events.id)
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'turn-finished'
        and json_extract(events.data, '$.reason') = 'failed' and events.created_at >= ${since}
        and events.id >= coalesce((select max(event_id) from external_messages
          where external_thread_id = ${id}), 0)
      union all
      select events.id, 'failed', json_extract(events.data, '$.name'), null,
        json_extract(events.data, '$.error'), null,
        (select count(*) from external_messages
          where external_messages.event_id = events.id)
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'run-failed'
        and events.created_at >= ${since}
        and events.id >= coalesce((select max(event_id) from external_messages
          where external_thread_id = ${id}), 0)
      order by eventId
    `,
  });

  return (yield* find(externalThreadId)).map(({ eventId, kind, name, content, why, about, sent }) =>
    kind === "failed"
      ? { kind, eventId, sent, name, why }
      : {
          kind,
          eventId,
          sent,
          name,
          about,
          text: (content ?? [])
            .flatMap(({ type, text }) => (type === "text" && text ? [text] : []))
            .join("\n\n"),
        },
  );
});
