import { randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import type { Fragment } from "effect/sql/Statement";

import { Id } from "@lumkin/api/ids.ts";
import { DrawnAs, ModelFailure, ToolFinished, UpcomingEvent } from "@lumkin/api/events.ts";
import { startThread } from "#thread/threads.ts";
import type { Message } from "./channel.ts";
import { isPreamble, isReply, isWorking } from "#thread/states.ts";

export type Audience = "private" | "shared";

export const findThread = Effect.fn("external.findThread")(function* (
  provider: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ id: Id, threadId: Id }),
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
    Request: Id,
    Result: Schema.Struct({ id: Id }),
    execute: (threadId) => sql`
      insert into external_threads ${sql.insert({
        id: randomUUID(),
        provider,
        external_id: externalId,
        audience,
        thread_id: threadId,
        workspace_id: audience === "shared" ? randomUUID() : null,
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

export const moveGroup = Effect.fn("external.moveGroup")(function* (
  provider: string,
  from: string,
  to: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const moved = yield* findThread(provider, from);

      if (Option.isNone(moved)) {
        return;
      }
      const { id } = moved.value;

      yield* sql`
        update external_threads set external_id = 'before:' || external_id, blocked_at = ${now}
        where provider = ${provider} and external_id = ${to}
      `;
      yield* sql`
        update external_threads set external_id = ${to}, blocked_at = null where id = ${id}
      `;
      yield* sql`
        delete from external_messages where external_thread_id = ${id} and direction = 'out'
          and payload is not null and edited_at is null
      `;
      yield* sql`
        update external_messages set external_id = 'before:' || seq where external_thread_id = ${id}
      `;
    }),
  );
});

export const nameGroup = Effect.fn("external.nameGroup")(function* (id: string, name: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update external_threads set name = ${name}
    where id = ${id} and name is not ${name}`;
});

export const groupsHere = Effect.fn("external.groupsHere")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({
      id: Id,
      provider: Schema.String,
      externalId: Schema.String,
      name: Schema.String,
    }),
    execute: () => sql`
      select thread_id as id, provider, external_id as externalId, coalesce(name, 'Group') as name
      from external_threads where audience = 'shared' and blocked_at is null
      order by created_at, id
    `,
  });

  return yield* find(undefined);
});

export const groupNames = Effect.fn("external.groupNames")(function* (
  workspaceIds: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Schema.Struct({ id: Id, name: Schema.String }),
    execute: (ids) => sql`
      select workspace_id as id, name from external_threads
      where name is not null and workspace_id in (select value from json_each(${JSON.stringify(ids)}))
      order by created_at
    `,
  });

  return new Map((yield* find([...new Set(workspaceIds)])).map(({ id, name }) => [id, name]));
});

const keepOlder = Effect.fnUntraced(function* (
  externalThreadId: string,
  externalId: string,
  same: Fragment,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update external_messages set external_id = 'before:' || seq
    where external_thread_id = ${externalThreadId} and external_id = ${externalId} and not (${same})
  `;
});

export const recordReceived = Effect.fn("external.recordReceived")(function* (message: {
  readonly externalThreadId: string;
  readonly externalId: string;
  readonly queueId?: string;
  readonly payload: unknown;
}) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const payload = JSON.stringify(message.payload);

  yield* keepOlder(
    message.externalThreadId,
    message.externalId,
    sql`direction = 'in' and (payload = ${payload} or queue_id is null
      or queue_id is ${message.queueId ?? null})`,
  );
  yield* sql`
    insert into external_messages ${sql.insert({
      external_thread_id: message.externalThreadId,
      external_id: message.externalId,
      direction: "in",
      queue_id: message.queueId ?? null,
      payload,
      created_at: createdAt,
    })} on conflict (external_thread_id, external_id)
    do update set queue_id = coalesce(external_messages.queue_id, excluded.queue_id)
  `;
});

export const recordShared = Effect.fn("external.recordShared")(function* (
  externalThreadId: string,
  messages: ReadonlyArray<Pick<Message, "id" | "payload" | "sentAt">>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql.withTransaction(
    Effect.forEach(
      messages,
      ({ id, payload, sentAt = now }) => sql`
        insert into external_messages ${sql.insert({
          external_thread_id: externalThreadId,
          external_id: id,
          direction: "in",
          payload: JSON.stringify(payload),
          created_at: sentAt,
          shared: 1,
        })} on conflict do nothing
      `,
      { discard: true },
    ),
  );
});

const spokenIn = `
  (select group_concat(part.value ->> 'text', char(10) || char(10))
    from json_each(events.data, '$.content') as part
    where part.value ->> 'type' = 'text')
`;

export const recentMessages = Effect.fn("external.recentMessages")(function* (
  externalThreadId: string,
  limit: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      seq: Schema.Int,
      received: Schema.NullOr(Schema.String),
      said: Schema.NullOr(Schema.String),
      at: Schema.Int,
    }),
    execute: (id) => sql`
      select * from (
        select messages.seq, messages.created_at as at,
          case messages.direction when 'in' then messages.payload end as received,
          ${sql.literal(spokenIn)} as said
        from external_messages messages left join events on events.id = messages.event_id
        where messages.external_thread_id = ${id} and coalesce(messages.part, 0) = 0
          and events.data -> 'reacted' is null
        order by messages.seq desc limit ${limit}
      ) order by seq
    `,
  });

  return yield* find(externalThreadId);
});

export const recordedAs = Effect.fn("external.recordedAs")(function* (
  externalThreadId: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({
      queueId: Schema.NullOr(Id),
      eventId: Schema.NullOr(Id),
      said: Schema.NullOr(Schema.String),
    }),
    execute: (externalId) => sql`
      select messages.queue_id as queueId, messages.event_id as eventId,
        ${sql.literal(spokenIn)} as said
      from external_messages messages left join events on events.id = messages.event_id
      where messages.external_thread_id = ${externalThreadId}
        and messages.external_id = ${externalId}
    `,
  });

  return yield* find(externalId);
});

export const saidLast = Effect.fn("external.saidLast")(function* (
  threadId: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ text: Schema.String, isLatest: Schema.BooleanFromBit }),
    execute: (id) => sql`
      select coalesce(${sql.literal(spokenIn)}, '') as text,
        not ${sql.literal(isWorking("threads.id"))}
          and not exists (select 1 from events later
            where later.thread_id = events.thread_id and later.seq > events.seq
              and later.type in ('input', 'model-responded', 'sent', 'run-failed')) as isLatest
      from events join threads on threads.id = events.thread_id
      where events.id = ${id} and threads.id = ${threadId}
        and events.type in ('model-responded', 'sent')
    `,
  });

  return Option.getOrNull(yield* find(eventId));
});

export const receivedAs = Effect.fn("external.receivedAs")(function* (
  externalThreadId: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({
      seq: Schema.Int,
      queueId: Schema.NullOr(Id),
      payload: Schema.String,
    }),
    execute: (externalId) => sql`
      select seq, queue_id as queueId, payload from external_messages
      where external_thread_id = ${externalThreadId} and external_id = ${externalId}
        and direction = 'in'
    `,
  });

  return yield* find(externalId);
});

export const changeReceived = Effect.fn("external.changeReceived")(function* (
  externalThreadId: string,
  externalId: string,
  payload: unknown,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update external_messages set payload = ${JSON.stringify(payload)}
    where external_thread_id = ${externalThreadId} and external_id = ${externalId}`;
});

export const keepCorrection = Effect.fn("external.keepCorrection")(function* (
  externalThreadId: string,
  queueId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const editedAt = yield* Clock.currentTimeMillis;

  yield* sql`update external_messages set edited_at = ${editedAt}
    where external_thread_id = ${externalThreadId} and queue_id = ${queueId}`;
});

export const forgetCorrection = Effect.fn("external.forgetCorrection")(function* (
  externalThreadId: string,
  queueId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update external_messages set edited_at = null
    where external_thread_id = ${externalThreadId} and queue_id = ${queueId}`;
});

export const keptCorrections = Effect.fn("external.keptCorrections")(function* (
  externalThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ queueId: Id, payload: Schema.String }),
    execute: (id) => sql`
      select queue_id as queueId, payload from external_messages
      where external_thread_id = ${id} and direction = 'in' and queue_id is not null
        and edited_at is not null
      order by seq
    `,
  });

  return yield* find(externalThreadId);
});

export const unpassed = Effect.fn("external.unpassed")(function* (
  externalThreadId: string,
  { heard, shared }: { readonly heard: number; readonly shared: number },
  upTo = Number.MAX_SAFE_INTEGER,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ payload: Schema.String }),
    execute: (id) => sql`
      with unpassed as (
        select seq, payload, created_at, shared from external_messages
        where external_thread_id = ${id} and direction = 'in' and seq <= ${upTo}
          and seq > coalesce((select max(seq) from external_messages
            where external_thread_id = ${id} and queue_id is not null), 0)
      )
      select payload from unpassed
      where seq in (select seq from unpassed where shared = 0 order by seq desc limit ${heard})
        or seq in (
          select seq from unpassed where shared = 1 order by created_at desc, seq desc
          limit ${shared}
        )
      order by created_at, seq
    `,
  });

  return yield* find(externalThreadId);
});

export const receivedFor = Effect.fn("external.receivedFor")(function* (
  externalThreadId: string,
  queueId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Schema.String, payload: Schema.fromJsonString(Schema.Unknown) }),
    execute: (id) => sql`
      select external_id as id, payload from external_messages
      where external_thread_id = ${externalThreadId} and queue_id = ${id} and direction = 'in'
    `,
  });

  return yield* find(queueId);
});

export const wasRecorded = Effect.fn("external.wasRecorded")(function* (
  externalThreadId: string,
  externalId: string,
  payload: unknown,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from external_messages
    where external_thread_id = ${externalThreadId} and external_id = ${externalId}
      and payload = ${JSON.stringify(payload)}
  `;

  return found.length > 0;
});

export const wasPassed = Effect.fn("external.wasPassed")(function* (
  externalThreadId: string,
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
  readonly externalThreadId: string;
  readonly externalId: string;
  readonly eventId: string;
  readonly part: number;
  readonly payload?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* keepOlder(
    message.externalThreadId,
    message.externalId,
    sql`event_id is ${message.eventId} and part is ${message.part}`,
  );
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

export const sentFor = Effect.fn("external.sentFor")(function* (eventId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({
      externalId: Schema.String,
      payload: Schema.NullOr(Schema.String),
    }),
    execute: (id) => sql`
      select external_id as externalId, payload from external_messages where event_id = ${id}
    `,
  });

  return yield* find(eventId);
});

export const recordRedrawn = Effect.fn("external.recordRedrawn")(function* (
  externalThreadId: string,
  externalId: string,
  payload: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update external_messages set payload = ${payload}
    where external_thread_id = ${externalThreadId} and external_id = ${externalId}`;
});

export const answeredCards = Effect.fn("external.answeredCards")(function* (
  externalThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      externalId: Schema.String,
      payload: Schema.String,
      accepted: Schema.BooleanFromBit,
      closed: Schema.BooleanFromBit,
    }),
    execute: (id) => sql`
      select sent.external_id as externalId, sent.payload,
        coalesce(answered.data, waiting.data -> 'answered') ->> 'answer' = 'connected' as accepted,
        coalesce(answered.data, waiting.data -> 'answered') ->> 'answer' = 'declined'
          and coalesce(answered.data, waiting.data -> 'answered') ->> 'result' is not null as closed
      from external_messages sent
      join events started on started.id = sent.event_id and started.type = 'tool-started'
      left join queue waiting on waiting.thread_id = started.thread_id
        and waiting.kind = 'card-answer'
        and waiting.data ->> '$.answered.toolCallId' = started.data ->> 'toolCallId'
      left join events answered on answered.thread_id = started.thread_id
        and answered.type = 'answered'
        and json_extract(answered.data, '$.toolCallId') = json_extract(started.data, '$.toolCallId')
      where sent.external_thread_id = ${id} and sent.direction = 'out'
        and sent.payload is not null and sent.edited_at is null
        and (answered.id is not null or waiting.id is not null)
      order by sent.seq
    `,
  });

  return yield* find(externalThreadId);
});

export const recordMoved = Effect.fn("external.recordMoved")(function* (
  provider: string,
  externalId: string,
  from: string,
  to: string,
) {
  if (from === to) {
    return;
  }
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update external_messages set external_id = ${to}
    where external_id = ${from} and direction = 'out' and external_thread_id =
      (select id from external_threads where provider = ${provider} and external_id = ${externalId})
  `;
});

export const recordEdited = Effect.fn("external.recordEdited")(function* (
  externalThreadId: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const editedAt = yield* Clock.currentTimeMillis;

  yield* sql`update external_messages set edited_at = ${editedAt}
    where external_thread_id = ${externalThreadId} and external_id = ${externalId}`;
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
    Result: Schema.Struct({ threadId: Id }),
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
    Result: Schema.Struct({ threadId: Id }),
    execute: (provider) => sql`
      select thread_id as threadId from external_threads
      where provider = ${provider} and blocked_at is null
    `,
  });

  return (yield* find(provider)).map(({ threadId }) => threadId);
});

const Linked = Schema.Struct({
  id: Id,
  externalId: Schema.String,
  audience: Schema.Literals(["private", "shared"]),
  name: Schema.NullOr(Schema.String),
  working: Schema.Int,
  asking: Schema.Int,
});

export const linkedState = Effect.fn("external.linkedState")(function* (
  provider: string,
  threadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Linked,
    execute: (id) => sql`
      select id, external_id as externalId, audience, name,
        ${sql.literal(isWorking("external_threads.thread_id"))} as working,
        exists (select 1 from asks where asks.thread_id = ${id}) as asking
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

export const groupAnswering = Effect.fn("external.groupAnswering")(function* (
  provider: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id, externalId: Schema.String }),
    execute: (id) => sql`
      select external_threads.id, external_id as externalId from external_threads
      join events on events.thread_id = external_threads.thread_id
      where events.id = ${id} and provider = ${provider}
    `,
  });

  return yield* find(eventId);
});

export const questionFor = Effect.fn("external.questionFor")(function* (
  externalThreadId: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ externalId: Schema.String, payload: Schema.String }),
    execute: (id) => sql`
      select received.external_id as externalId, received.payload from external_threads
      join events answer on answer.id = ${eventId} and answer.type not in ('sent', 'run-failed')
      join events on events.thread_id = external_threads.thread_id
      join external_messages received on received.external_thread_id = external_threads.id
        and received.direction = 'in'
        and received.queue_id = json_extract(events.data, '$.queueId')
      where external_threads.id = ${id} and events.type = 'input' and events.seq < answer.seq
        and not exists (select 1 from events ended where ended.thread_id = events.thread_id
          and ended.type = 'turn-finished' and ended.seq > events.seq and ended.seq < answer.seq)
      order by events.seq desc limit 1
    `,
  });

  return yield* find(externalThreadId);
});

const Texts = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) })),
);

const Failure = Schema.fromJsonString(ModelFailure);
const About = Schema.fromJsonString(UpcomingEvent);
const Drawn = Schema.fromJsonString(DrawnAs);
const Files = Schema.fromJsonString(ToolFinished);

export const unsentReplies = Effect.fn("external.unsentReplies")(function* (
  externalThreadId: string,
  since: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const lastSent = sql`coalesce((select max(answered.seq) from external_messages
    join events answered on answered.id = external_messages.event_id
    where external_messages.external_thread_id = ${externalThreadId}), 0)`;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      eventId: Id,
      kind: Schema.Literals(["reply", "files", "reaction", "poll", "failed"]),
      name: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Texts),
      why: Schema.NullOr(Failure),
      lentBy: Schema.NullOr(Id),
      about: Schema.NullOr(About),
      drawnAs: Schema.NullOr(Drawn),
      previews: Schema.BooleanFromBit,
      preamble: Schema.BooleanFromBit,
      files: Schema.NullOr(Files),
      sent: Schema.Int,
    }),
    execute: (id) => sql`
      select events.seq, events.id as eventId, 'reply' as kind,
        null as name,
        json_extract(events.data, '$.content') as content, null as why, null as lentBy,
        json_extract(events.data, '$.event') as about,
        events.data -> 'drawnAs' as drawnAs,
        not exists (select 1 from automations
          where automations.id = json_extract(events.data, '$.automationId')
            and json_extract(automations.trigger, '$.kind') in ('looks', 'private-looks')) as previews,
        ${sql.literal(isPreamble)} as preamble, null as files,
        (select count(*) from external_messages
          where external_messages.event_id = events.id) as sent
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.created_at >= ${since}
        and ((events.type = 'sent' and events.data -> 'card' is null)
          or ${sql.literal(isReply)} or ${sql.literal(isPreamble)})
        and events.seq >= ${lastSent}
      union all
      select events.seq, events.id,
        case when events.data -> 'reacted' is not null then 'reaction'
          when events.data -> 'poll' is not null then 'poll' else 'files' end,
        null, null, null, null, null, null, 1, 0, events.data,
        (select count(*) from external_messages
          where external_messages.event_id = events.id)
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'tool-finished'
        and coalesce(events.data -> 'sent', events.data -> 'reacted', events.data -> 'poll') is not null and events.created_at >= ${since}
        and events.seq >= ${lastSent}
      union all
      select events.seq, events.id, 'failed', null, null,
        (select json_extract(responded.data, '$.error')
          from events responded
          where responded.thread_id = events.thread_id and responded.type = 'model-responded'
            and responded.seq < events.seq
            and responded.seq > coalesce((select max(input.seq) from events input
              where input.thread_id = events.thread_id and input.type = 'input'
                and input.seq < events.seq), 0)
          order by responded.seq desc limit 1),
        null, null, null, 1, 0, null,
        (select count(*) from external_messages
          where external_messages.event_id = events.id)
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'turn-finished'
        and json_extract(events.data, '$.reason') = 'failed' and events.created_at >= ${since}
        and events.seq >= ${lastSent}
      union all
      select events.seq, events.id, 'failed', json_extract(events.data, '$.name'), null,
        coalesce(json_extract(events.data, '$.error'), json_extract(events.data, '$.lent.error')),
        events.data ->> '$.lent.by', null, null, 1, 0, null,
        (select count(*) from external_messages
          where external_messages.event_id = events.id)
      from external_threads join events on events.thread_id = external_threads.thread_id
      where external_threads.id = ${id} and events.type = 'run-failed'
        and events.created_at >= ${since}
        and events.seq >= ${lastSent}
      order by seq
    `,
  });

  return (yield* find(externalThreadId)).map(
    ({
      eventId,
      kind,
      name,
      content,
      why,
      lentBy,
      about,
      drawnAs,
      previews,
      preamble,
      files,
      sent,
    }) => {
      switch (kind) {
        case "failed":
          return { kind, eventId, sent, name, why, lentBy };
        case "files":
          return { kind, eventId, sent, files };
        case "reaction":
          return { kind, eventId, sent, reacted: files?.reacted };
        case "poll":
          return { kind, eventId, sent, poll: files?.poll };
        case "reply":
          return {
            kind,
            eventId,
            sent,
            about,
            drawnAs,
            previews,
            preamble,
            text: (content ?? [])
              .flatMap(({ type, text }) => (type === "text" && text ? [text] : []))
              .join("\n\n"),
          };
      }
    },
  );
});
