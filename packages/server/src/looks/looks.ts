import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { ownersWords } from "#words.ts";
import { isSetTime } from "./times.ts";
import { type Automation, changed, keptAutomations } from "#automations/automations.ts";
import { ownersZone } from "#settings.ts";

const forTheOwner = `Your job is to make sure the owner knows about anything they should be aware of, and to think ahead with them about what's on their mind.

Look across everything: what's new, what's coming up, what's still open, and what they've been thinking about lately, in every chat they're in, whether or not they asked you to do anything about it. Look things up until you understand what matters to them and whether it's already dealt with.

If there's something they should know, or you found something that would help with what's on their mind, send one short message. If it'll matter later, set a time to look again. Otherwise do nothing.

When what would help them depends on something only they know, ask them that, instead of guessing or telling them what to do in each case. Ask one thing, and make clear why it matters. Don't ask just to get to know them, and don't ask again about something they didn't answer.

Leave what's discussed in a group to that group, unless something only you can see here adds to it.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Assume they know about whatever they're in the middle of, and don't repeat what they were already told in a chat.

They see their own email, calendar and chats, so a message has to save them from missing something, give them time they'd otherwise lose, bring them something new that they'd be glad to have, or ask what you need to know to do one of those.`;

const forAGroup = `Your job is to help the people in this group with what they've been planning, considering or trying to sort out together.

Look through what's been said here, what's still open and what's coming up. Look things up until you understand what matters to them and whether it's already dealt with.

If you found something that would help them, and hearing it later would be too late, send one short message. If it can wait, set a time to look again when it would be most useful to them. Otherwise do nothing.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Assume they know about whatever they're in the middle of, and don't repeat what was already said here.

Whoever asked you something here already has your answer, and can ask for more. Don't add to it, unless it was wrong or something has changed that matters to them. A message interrupts everyone. So it has to save them from missing something, give them time they'd otherwise lose, or bring them something new that they'd all be glad to have.`;

const trigger = JSON.stringify({ kind: "looks" });

export const isLook = ({ trigger }: Automation) => trigger.kind === "looks";

export const theOwnersLook = Effect.map(keptAutomations(), (all) =>
  all.find((automation) => isLook(automation) && automation.private),
);

const Thread = Schema.Struct({ threadId: Id });

export const privateThread = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Thread,
    execute: () => sql`
      select coalesce(
        (select external_threads.thread_id from external_threads
          left join events on events.thread_id = external_threads.thread_id
            and events.type = 'input' and events.data ->> 'automationId' is null
          where external_threads.audience = 'private' and external_threads.blocked_at is null
          group by external_threads.id
          order by max(events.seq) desc limit 1),
        (select id from threads where main = 1)
      ) as threadId
    `,
  });

  return (yield* find(undefined)).threadId;
});

const groups = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Thread,
    execute: () => sql`
      select thread_id as threadId from external_threads
      where audience = 'shared' and blocked_at is null
    `,
  });

  return yield* find(undefined);
});

export const setUpLooks = Effect.fn("looks.setUp")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const name = (yield* ownersWords).looksName;
  const looks = (yield* keptAutomations()).filter(isLook);
  const owners = looks.find((look) => look.private);
  const missing = [
    ...(owners === undefined
      ? [{ threadId: yield* privateThread(), instructions: forTheOwner }]
      : []),
    ...(yield* groups)
      .filter(({ threadId }) => !looks.some((look) => look.threadId === threadId))
      .map(({ threadId }) => ({ threadId, instructions: forAGroup })),
  ];

  for (const look of looks) {
    yield* sql`
      update automations set name = ${name},
        instructions = ${look.private ? forTheOwner : forAGroup}
      where id = ${look.id} and changed_at = created_at
    `;
  }
  for (const { threadId, instructions } of missing) {
    yield* sql`insert into automations ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      name,
      instructions,
      trigger,
      read_only: 1,
      made_by: "lumkin",
      enabled_at: now,
      created_at: now,
      changed_at: now,
    })}`;
  }
  if (missing.length > 0) {
    yield* changed;
  }
});

export const inPrivateThread = Effect.fnUntraced(function* (look: Automation) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const threadId = yield* privateThread();
  const id = randomUUID();

  if (look.threadId === threadId) {
    return look;
  }
  yield* sql`
    insert into automations (id, thread_id, name, instructions, trigger, read_only, made_by,
      enabled_at, created_at, changed_at)
    select ${id}, ${threadId}, name, instructions, trigger, read_only, made_by,
      enabled_at, created_at, changed_at
    from automations where id = ${look.id}
  `;
  yield* sql`update automations set deleted_at = ${now} where id = ${look.id}`;

  return { ...look, id, threadId };
});

const inAGroup = `automations.thread_id in (
  select thread_id from external_threads where audience = 'shared'
)`;

const runsOf = Effect.fnUntraced(function* (look: Automation) {
  const sql = yield* SqlClient.SqlClient;

  return sql`json_extract(automations.trigger, '$.kind') = 'looks' and ${
    look.private ? sql`not ${sql.literal(inAGroup)}` : sql`automations.thread_id = ${look.threadId}`
  }`;
});

export const lastLook = Effect.fnUntraced(function* (look: Automation) {
  const sql = yield* SqlClient.SqlClient;
  const [latest] = yield* sql<{ readonly dueAt: number; readonly failed: number }>`
    select automation_runs.due_at as dueAt, coalesce((
      select json_extract(events.data, '$.reason') = 'failed' from events
      where events.thread_id = automation_runs.thread_id and events.type = ${turnFinished}
      order by events.seq desc limit 1
    ), 0) as failed
    from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where ${yield* runsOf(look)} order by automation_runs.due_at desc limit 1
  `;

  return { at: latest?.dueAt ?? 0, failed: latest?.failed === 1 };
});

const toldFor = Duration.toMillis("30 days");
const mostTold = 60;

const Told = Schema.Struct({ at: Schema.Int, text: Schema.String });

export const toldBefore = Effect.fnUntraced(function* (look: Automation) {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* runsOf(look);
  const since = (yield* Clock.currentTimeMillis) - toldFor;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Told,
    execute: () => sql`
      select automation_messages.created_at as at, automation_messages.text
      from automation_messages
      join automation_runs on automation_runs.id = automation_messages.run_id
      join automations on automations.id = automation_runs.automation_id
      where ${runs} and automation_messages.created_at > ${since}
      order by automation_messages.seq desc limit ${mostTold}
    `,
  });
  const [any] = yield* sql`
    select 1 from automation_messages
    join automation_runs on automation_runs.id = automation_messages.run_id
    join automations on automations.id = automation_runs.automation_id
    where ${runs} limit 1
  `;

  return { told: (yield* find(undefined)).toReversed(), first: any === undefined };
});

export const lookIn = Effect.fn("looks.in")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({
      home: Id,
      group: Schema.BooleanFromBit,
      name: Schema.String,
      dueAt: Schema.Int,
    }),
    execute: (id) => sql`
      select automations.thread_id as home, ${sql.literal(inAGroup)} as "group", automations.name, automation_runs.due_at as dueAt
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      where automation_runs.thread_id = ${id}
        and json_extract(automations.trigger, '$.kind') = 'looks'
    `,
  });
  const found = yield* find(threadId);
  const zone = yield* ownersZone;

  return Option.map(found, ({ dueAt, ...look }) => ({
    ...look,
    atSetTime: isSetTime(dueAt, zone),
  }));
});
