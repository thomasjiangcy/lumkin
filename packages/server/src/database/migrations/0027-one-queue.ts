import { randomUUID } from "node:crypto";

import { Array, Config, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Migration } from "#database/migrator.ts";
import { aboutCard, fromNook } from "./0027-what-was-said.ts";

const moving = `create temp table if not exists moving (
  seq integer primary key,
  id text not null,
  thread_id text not null,
  kind text not null,
  data text not null,
  key text,
  created_at integer not null
) strict`;

const rewritten = `create temp table if not exists rewritten (
  event_id text primary key,
  text text not null
) strict`;

const newId = `lower(
  hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) ||
  '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))
)`;

const State = Schema.Literals(["asking", "published", "failed"]);
const Failure = Schema.NullOr(
  Schema.fromJsonString(
    Schema.Struct({
      message: Schema.String,
      reason: Schema.optionalKey(Schema.String),
      resetAt: Schema.optionalKey(Schema.Int),
      provider: Schema.optionalKey(Schema.String),
    }),
  ),
);

const FromNook = Schema.Struct({
  threadId: Schema.String,
  buildThreadId: Schema.String,
  id: Schema.String,
  name: Schema.String,
  state: State,
  text: Schema.String,
  error: Failure,
  createdAt: Schema.Int,
});

const SentFromNook = Schema.Struct({
  eventId: Schema.String,
  id: Schema.String,
  name: Schema.String,
  state: State,
  text: Schema.String,
  error: Failure,
});

const Settled = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  toolCallId: Schema.String,
  action: Schema.fromJsonString(
    Schema.Struct({
      kind: Schema.Literals(["email", "invitation", "share"]),
      group: Schema.optionalKey(Schema.Struct({ name: Schema.NullOr(Schema.String) })),
      from: Schema.optionalKey(
        Schema.Array(Schema.Struct({ kind: Schema.String, id: Schema.String })),
      ),
    }),
  ),
  state: Schema.Literals(["done", "dropped", "failed", "unsure", "outdated"]),
  answer: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
  changedAt: Schema.Int,
});

const address = Config.schema(Schema.URLFromString, "LUMKIN_URL");

const linkTo = Effect.map(Effect.option(address), (url) => {
  const origin = Option.match(url, { onNone: () => "", onSome: ({ origin }) => origin });

  return (nookId: string) => `${origin}/nooks/${nookId}`;
});

const ownersLanguage = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [chosen] = yield* sql<{ readonly language: string }>`
    select value ->> '$' as language from settings where key = 'locale.language'
  `;

  return chosen?.language;
});

const optional = <A>(name: string, value: A | null) => (value === null ? {} : { [name]: value });

const addAll = Effect.fnUntraced(function* (table: string, rows: ReadonlyArray<object>) {
  const sql = yield* SqlClient.SqlClient;

  for (const row of rows) {
    yield* sql`insert into ${sql(table)} ${sql.insert({ ...row })}`;
  }
});

const nookResults = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const link = yield* linkTo;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: FromNook,
    execute: () => sql`
      select nook_messages.thread_id as threadId, nook_messages.build_thread_id as buildThreadId,
        nook_builds.nook_id as id, nook_builds.name, nook_messages.state, nook_messages.text,
        nook_messages.error, nook_messages.created_at as createdAt
      from nook_messages join nook_builds on nook_builds.thread_id = nook_messages.build_thread_id
      where nook_messages.event_id is null order by nook_messages.seq
    `,
  });

  return (yield* find(undefined)).map(
    ({ threadId, buildThreadId, id, name, state, text, error, createdAt }) => ({
      id: randomUUID(),
      thread_id: threadId,
      kind: "nook-result",
      data: JSON.stringify({
        id,
        name,
        threadId: buildThreadId,
        state,
        text,
        ...optional("link", state === "published" ? link(id) : null),
        ...optional("error", error),
      }),
      created_at: createdAt,
    }),
  );
});

const settledCards = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Settled,
    execute: () => sql`
      select id, thread_id as threadId, tool_call_id as toolCallId, action, state, answer, problem,
        changed_at as changedAt
      from held_actions
      where told = 0 and state in ('done', 'dropped', 'failed', 'unsure', 'outdated')
      order by changed_at, rowid
    `,
  });

  return (yield* find(undefined)).map(({ threadId, toolCallId, changedAt, ...held }) => ({
    id: randomUUID(),
    thread_id: threadId,
    kind: "card-answer",
    data: JSON.stringify({
      answered: { toolCallId, answer: "settled", result: aboutCard(held) },
      held: held.id,
      ...(held.state === "failed" || held.state === "unsure" ? {} : { quiet: true }),
    }),
    created_at: changedAt,
  }));
});

const sentFromNooks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const language = yield* ownersLanguage;
  const link = yield* linkTo;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: SentFromNook,
    execute: () => sql`
      select id as eventId, data ->> '$.nook.id' as id, data ->> '$.nook.name' as name,
        data ->> '$.nook.state' as state, coalesce(data ->> '$.content[0].text', '') as text,
        data -> '$.nook.error' as error
      from events where type = 'sent' and data -> 'nook' is not null order by seq
    `,
  });

  return (yield* find(undefined)).map(({ eventId, id, ...sent }) => ({
    event_id: eventId,
    text: fromNook(language, { ...sent, link: link(id) }),
  }));
});

const copyFirst = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.unsafe(moving);
  yield* sql.unsafe(rewritten);
  yield* addAll(
    "moving",
    Array.appendAll(yield* Effect.orDie(nookResults), yield* Effect.orDie(settledCards)),
  );
  yield* addAll("rewritten", yield* Effect.orDie(sentFromNooks));
});

export const oneQueue: Migration = {
  name: "0027_one_queue",
  copyFirst,
  statements: [
    moving,
    rewritten,
    `insert into moving (id, thread_id, kind, data, created_at)
      select id, thread_id, case
        when data -> 'background' is not null then 'nook-request'
        when data -> 'automationId' is not null then 'automation'
        else 'message'
      end, data, created_at from queue order by seq`,
    `insert into moving (id, thread_id, kind, data, created_at)
      select ${newId}, thread_id, 'card-answer', case
        when answer = 'connected' and detail is not null
          then json_set(answered, '$.answered.connected', json(detail))
        else answered
      end, created_at
      from (
        select rowid as place, thread_id, answer, detail, created_at, json_patch('{}', json_object(
          'answered', json_object('toolCallId', tool_call_id, 'answer', answer, 'result', result),
          'quiet', case when answer = 'declined' then json('true') end
        )) as answered from asks where answer in ('connected', 'declined')
      ) order by created_at, place`,
    `insert into moving (id, thread_id, kind, data, key, created_at)
      select ${newId}, coalesce(automation_messages.thread_id, automations.thread_id), 'notice',
        json_patch('{}', json_object(
          'automationId', automations.id,
          'name', automations.name,
          'runThreadId', automation_runs.thread_id,
          'event', json(automation_messages.about),
          'content', case when automation_messages.text = '' then json_array()
            else json_array(json_object('type', 'text', 'text', automation_messages.text)) end
        )),
        'sent:' || automation_runs.thread_id || ':' || automation_messages.tool_call_id,
        automation_messages.created_at
      from automation_messages
      join automation_runs on automation_runs.id = automation_messages.run_id
      join automations on automations.id = automation_runs.automation_id
      where automation_messages.event_id is null and automation_messages.held_id is null
      order by automation_messages.seq`,
    `insert into moving (id, thread_id, kind, data, key, created_at)
      select ${newId}, automation_messages.thread_id, 'notice', json_object(
          'automationId', automations.id,
          'name', automations.name,
          'runThreadId', automation_runs.thread_id,
          'card', json_object(
            'id', held_actions.id,
            'group', held_actions.action ->> '$.group.name',
            'why', held_actions.action ->> '$.why'
          ),
          'content', json_array(json_object('type', 'text', 'text', automation_messages.text))
        ),
        'sent:' || automation_runs.thread_id || ':' || automation_messages.tool_call_id,
        automation_messages.created_at
      from automation_messages
      join held_actions on held_actions.id = automation_messages.held_id
      join automation_runs on automation_runs.id = automation_messages.run_id
      join automations on automations.id = automation_runs.automation_id
      where automation_messages.event_id is null
      order by automation_messages.seq`,
    `insert into moving (id, thread_id, kind, data, key, created_at)
      with last as (
        select thread_id, max(seq) as seq from events where type = 'model-responded'
        group by thread_id
      )
      select ${newId}, coalesce(automation_failures.thread_id, automations.thread_id),
        'automation-failed', json_patch('{}', json_object(
          'automationId', automations.id,
          'name', automations.name,
          'runThreadId', automation_runs.thread_id,
          'error', case when responded.data ->> 'lentBy' is null
            then json(responded.data -> 'error') end,
          'lent', case when responded.data ->> 'lentBy' is not null then json_object(
            'by', responded.data ->> 'lentBy', 'error', json(responded.data -> 'error')) end
        )),
        'failed:' || automation_runs.thread_id,
        automation_failures.created_at
      from automation_failures
      join automation_runs on automation_runs.id = automation_failures.run_id
      join automations on automations.id = automation_runs.automation_id
      left join last on last.thread_id = automation_runs.thread_id
      left join events as responded on responded.seq = last.seq
      where automation_failures.event_id is null
      order by automation_failures.created_at, automation_runs.id`,
    `insert into moving (id, thread_id, kind, data, created_at)
      select ${newId}, thread_id, 'notice',
        json_object('content', json_array(json_object('type', 'text', 'text', text))), created_at
      from own_messages where event_id is null order by seq`,
    "drop table queue",
    `create table queue (
      seq integer primary key autoincrement,
      id text not null unique,
      thread_id text not null references threads (id),
      kind text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "create index queue_by_thread on queue (thread_id, seq)",
    `insert into queue (id, thread_id, kind, data, created_at)
      select id, thread_id, kind, data, created_at from moving order by created_at, seq`,
    `insert into idempotency_keys (key, thread_id, queue_id, created_at)
      select key, thread_id, id, created_at from moving where key is not null
      union all
      select 'sent:' || automation_runs.thread_id || ':' || automation_messages.tool_call_id,
        events.thread_id, events.id, automation_messages.created_at
      from automation_messages
      join events on events.id = automation_messages.event_id
      join automation_runs on automation_runs.id = automation_messages.run_id
      where automation_runs.thread_id is not null
      union all
      select 'failed:' || automation_runs.thread_id, events.thread_id, events.id,
        automation_failures.created_at
      from automation_failures
      join events on events.id = automation_failures.event_id
      join automation_runs on automation_runs.id = automation_failures.run_id`,
    "drop trigger events_never_change",
    `update events set data = json_set(json_remove(data, '$.nook'), '$.content',
        json_array(json_object('type', 'text', 'text', rewritten.text)))
      from rewritten where rewritten.event_id = events.id`,
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `insert or replace into message_text (event_id, seq, thread_id, author_id, sent_at, text)
      select events.id, events.seq, events.thread_id, null, events.created_at, rewritten.text
      from rewritten join events on events.id = rewritten.event_id`,
    "create index events_sent on events (created_at) where type = 'sent'",
    "drop table automation_messages",
    "drop table automation_failures",
    "drop table nook_messages",
    "drop table own_messages",
    "delete from asks where answer is not null",
    "alter table asks drop column answer",
    "alter table asks drop column result",
    "drop index held_actions_untold",
    "alter table held_actions drop column told",
    "drop table temp.moving",
    "drop table temp.rewritten",
  ],
};
