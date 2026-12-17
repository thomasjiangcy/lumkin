import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { startThread } from "#thread/threads.ts";

export type Audience = "private" | "shared";

export const threadFor = Effect.fn("external.threadFor")(function* (
  provider: string,
  externalId: string,
  audience: Audience,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ id: Schema.Int, threadId: Schema.Int }),
    execute: (id) => sql`
      select id, thread_id as threadId from external_threads
      where provider = ${provider} and external_id = ${id}
    `,
  });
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
  const found = yield* find(externalId);

  if (Option.isSome(found)) {
    return found.value;
  }
  const threadId = yield* startThread();
  const { id } = yield* insert(threadId);

  return { id, threadId };
});

export const recordReceived = Effect.fn("external.recordReceived")(function* (message: {
  readonly externalThreadId: number;
  readonly externalId: string;
  readonly queueId: number;
  readonly payload: unknown;
}) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into external_messages ${sql.insert({
      external_thread_id: message.externalThreadId,
      external_id: message.externalId,
      direction: "in",
      queue_id: message.queueId,
      payload: JSON.stringify(message.payload),
      created_at: createdAt,
    })} on conflict (external_thread_id, external_id) do nothing
  `;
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
      result: Schema.NullOr(Schema.String),
    }),
    execute: (id) => sql`
      select sent.id, sent.external_id as externalId, sent.payload,
        json_extract(finished.data, '$.content[0].text') as result
      from external_messages sent
      join events started on started.id = sent.event_id and started.type = 'tool-started'
      join events finished on finished.thread_id = started.thread_id
        and finished.type = 'tool-finished'
        and json_extract(finished.data, '$.toolCallId') = json_extract(started.data, '$.toolCallId')
      where sent.external_thread_id = ${id} and sent.direction = 'out'
        and sent.payload is not null and sent.edited_at is null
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
      select id, external_id as externalId,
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

const Texts = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) })),
);

const Failure = Schema.fromJsonString(
  Schema.Struct({
    api: Schema.String,
    provider: Schema.String,
    reason: Schema.NullOr(Schema.String),
    message: Schema.String,
    resetAt: Schema.NullOr(Schema.Number),
  }),
);

export const unsentReplies = Effect.fn("external.unsentReplies")(function* (
  externalThreadId: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({
      eventId: Schema.Int,
      kind: Schema.Literals(["reply", "failed"]),
      content: Schema.NullOr(Texts),
      why: Schema.NullOr(Failure),
      sent: Schema.Int,
    }),
    execute: (id) => sql`
      select events.id as eventId, 'reply' as kind,
        json_extract(events.data, '$.content') as content, null as why,
        (select count(*) from external_messages
          where external_messages.event_id = events.id) as sent
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'model-responded'
        and json_extract(events.data, '$.stopReason') = 'stop'
        and events.id >= coalesce((select max(event_id) from external_messages
          where external_thread_id = ${id}), 0)
      union all
      select events.id, 'failed', null,
        (select case when json_extract(responded.data, '$.error') is null then null
            else json_object(
              'api', json_extract(responded.data, '$.api'),
              'provider', json_extract(responded.data, '$.provider'),
              'reason', json_extract(responded.data, '$.error.reason'),
              'message', json_extract(responded.data, '$.error.message'),
              'resetAt', json_extract(responded.data, '$.error.resetAt')) end
          from events responded
          where responded.thread_id = events.thread_id and responded.type = 'model-responded'
            and responded.id < events.id
            and responded.id > coalesce((select max(input.id) from events input
              where input.thread_id = events.thread_id and input.type = 'input'
                and input.id < events.id), 0)
          order by responded.id desc limit 1),
        (select count(*) from external_messages
          where external_messages.event_id = events.id)
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'turn-finished'
        and json_extract(events.data, '$.reason') = 'failed'
        and events.id >= coalesce((select max(event_id) from external_messages
          where external_thread_id = ${id}), 0)
      order by eventId
    `,
  });

  return (yield* find(externalThreadId)).map(({ eventId, kind, content, why, sent }) =>
    kind === "failed"
      ? { kind, eventId, sent, why }
      : {
          kind,
          eventId,
          sent,
          text: (content ?? [])
            .flatMap(({ type, text }) => (type === "text" && text ? [text] : []))
            .join("\n\n"),
        },
  );
});
