import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { ownerId } from "#people.ts";
import { ownersWords } from "#words.ts";
import { isSetTime } from "./times.ts";
import { type Automation, changed, keptAutomations, ownersZone } from "#automations/automations.ts";

const instructions = `Your job is to make sure the owner knows about anything they should be aware of, and to think ahead with them about what's on their mind.

Look across everything: what's new, what's coming up, what's still open, and what they've been thinking about lately, in every chat they're in, whether or not they asked you to do anything about it. Look things up until you understand what matters to them and whether it's already dealt with.

If there's something they should know, or you found something that would help with what's on their mind, send one short message. If it'll matter later, set a time to look again. Otherwise do nothing.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Assume they know about whatever they're in the middle of, and don't repeat what they were already told in a chat.

They see their own email, calendar and chats, so a message has to save them from missing something, give them time they'd otherwise lose, or bring them something new that they'd be glad to have.`;

const trigger = JSON.stringify({ kind: "looks" });

export const theLooks = Effect.map(keptAutomations(), (all) =>
  all.find((automation) => automation.trigger.kind === "looks"),
);

const Thread = Schema.Struct({ threadId: Id });

export const latestPrivateThread = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const owner = yield* ownerId();
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Thread,
    execute: () => sql`
      select coalesce(
        (select threads.id from events
          join threads on threads.id = events.thread_id
          left join external_threads on external_threads.thread_id = threads.id
          where events.type = 'input'
            and json_extract(events.data, '$.authorId') = ${owner}
            and json_extract(events.data, '$.automationId') is null
            and (threads.main = 1
              or (external_threads.audience = 'private' and external_threads.blocked_at is null))
          order by events.seq desc limit 1),
        (select id from threads where main = 1)
      ) as threadId
    `,
  });

  return (yield* find(undefined)).threadId;
});

export const setUpLooks = Effect.fn("looks.setUp")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const name = (yield* ownersWords).looksName;
  const found = yield* theLooks;

  if (found === undefined) {
    yield* sql`insert into automations ${sql.insert({
      id: randomUUID(),
      thread_id: yield* latestPrivateThread(),
      name,
      instructions,
      trigger,
      read_only: 1,
      made_by: "lumkin",
      enabled_at: now,
      created_at: now,
      changed_at: now,
    })}`;
    return yield* changed;
  }
  yield* sql`
    update automations set name = ${name}, instructions = ${instructions}
    where id = ${found.id} and changed_at = created_at
  `;
});

export const inLatestThread = Effect.fnUntraced(function* (automation: Automation) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const threadId = yield* latestPrivateThread();
  const id = randomUUID();

  if (automation.threadId === threadId) {
    return automation;
  }
  yield* sql`
    insert into automations (id, thread_id, name, instructions, trigger, read_only, made_by,
      enabled_at, created_at, changed_at)
    select ${id}, ${threadId}, name, instructions, trigger, read_only, made_by,
      enabled_at, created_at, changed_at
    from automations where id = ${automation.id}
  `;
  yield* sql`update automations set deleted_at = ${now} where id = ${automation.id}`;

  return { ...automation, id, threadId };
});

const isLook = "json_extract(automations.trigger, '$.kind') = 'looks'";

export const lastLook = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [latest] = yield* sql<{ readonly dueAt: number; readonly failed: number }>`
    select automation_runs.due_at as dueAt, coalesce((
      select json_extract(events.data, '$.reason') = 'failed' from events
      where events.thread_id = automation_runs.thread_id and events.type = ${turnFinished}
      order by events.seq desc limit 1
    ), 0) as failed
    from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where ${sql.literal(isLook)} order by automation_runs.due_at desc limit 1
  `;

  return { at: latest?.dueAt ?? 0, failed: latest?.failed === 1 };
});

const toldFor = Duration.toMillis("7 days");
const mostTold = 20;

const Told = Schema.Struct({ at: Schema.Int, text: Schema.String });

export const toldBefore = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - toldFor;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Told,
    execute: () => sql`
      select automation_messages.created_at as at, automation_messages.text
      from automation_messages
      join automation_runs on automation_runs.id = automation_messages.run_id
      join automations on automations.id = automation_runs.automation_id
      where ${sql.literal(isLook)} and automation_messages.created_at > ${since}
      order by automation_messages.seq desc limit ${mostTold}
    `,
  });
  const [any] = yield* sql`
    select 1 from automation_messages
    join automation_runs on automation_runs.id = automation_messages.run_id
    join automations on automations.id = automation_runs.automation_id
    where ${sql.literal(isLook)} limit 1
  `;

  return { told: (yield* find(undefined)).toReversed(), first: any === undefined };
});

export const lookIn = Effect.fn("looks.in")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ home: Id, name: Schema.String, dueAt: Schema.Int }),
    execute: (id) => sql`
      select automations.thread_id as home, automations.name, automation_runs.due_at as dueAt
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      where automation_runs.thread_id = ${id} and ${sql.literal(isLook)}
    `,
  });
  const found = yield* find(threadId);
  const zone = yield* ownersZone;

  return Option.map(found, ({ dueAt, ...look }) => ({
    ...look,
    atSetTime: isSetTime(dueAt, zone),
  }));
});
