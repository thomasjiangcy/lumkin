import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { ownersWords } from "#words.ts";
import { isSetTime } from "./times.ts";
import { type Automation, changed, keptAutomations } from "#automations/automations.ts";
import { jobForAGroup } from "#sharing/request.ts";
import { privateThread } from "#notifications/place.ts";
import { ownersZone } from "#settings.ts";

const forTheOwner = `Your job is to make sure the owner knows about anything they should be aware of, and to think ahead with them about what's on their mind.

Look across everything: what's new, what's coming up, what's still open, and what they've been thinking about lately, in every chat they're in, whether or not they asked you to do anything about it. Look things up until you understand what matters to them and whether it's already dealt with.

If there's something they should know, or you found something that would help with what's on their mind, send one short message. If it'll matter later, set a time to look again. Otherwise do nothing.

If you once had to turn them down and you can do it now, tell them so, once. That can wait.

When what would help them depends on something only they know, ask them that, instead of guessing or telling them what to do in each case. Ask one thing, and make clear why it matters. Don't ask just to get to know them, and don't ask again about something they didn't answer.

Leave what's discussed in a group to that group, unless something only you can see here adds to it.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Assume they know about whatever they're in the middle of, and don't repeat what they were already told in a chat.

They see their own email, calendar and chats, so a message has to save them from missing something, give them time they'd otherwise lose, bring them something new that they'd be glad to have, or ask what you need to know to do one of those.`;

const forAGroup = `Your job is to help the people in this group with what they've been planning, considering or trying to sort out together.

Look through what's been said here, what's still open and what's coming up. Look things up until you understand what matters to them and whether it's already dealt with.

If you found something that would help them, and hearing it later would be too late, send one short message. If it can wait, set a time to look again when it would be most useful to them. Otherwise do nothing.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Assume they know about whatever they're in the middle of, and don't repeat what was already said here.

Whoever asked you something here already has your answer, and can ask for more. Don't add to it, unless it was wrong or something has changed that matters to them. A message interrupts everyone. So it has to save them from missing something, give them time they'd otherwise lose, or bring them something new that they'd all be glad to have.`;

const looks = JSON.stringify({ kind: "looks" });
const privateLooks = (group: string) => JSON.stringify({ kind: "private-looks", group });

export const isLook = ({ trigger }: Automation) => trigger.kind === "looks";

export const theOwnersLook = Effect.map(keptAutomations(), (all) =>
  all.find((automation) => isLook(automation) && automation.private),
);

const Thread = Schema.Struct({ threadId: Id });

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
  const kept = yield* keptAutomations();
  const home = yield* privateThread();
  const jobs = [
    {
      threadId: home,
      trigger: looks,
      instructions: forTheOwner,
      isDone: (look: Automation) => isLook(look) && look.private,
    },
    ...(yield* groups).flatMap(({ threadId }) => [
      {
        threadId,
        trigger: looks,
        instructions: forAGroup,
        isDone: (look: Automation) => isLook(look) && look.threadId === threadId,
      },
      {
        threadId: home,
        trigger: privateLooks(threadId),
        instructions: jobForAGroup,
        isDone: ({ trigger }: Automation) =>
          trigger.kind === "private-looks" && trigger.group === threadId,
      },
    ]),
  ];
  const missing = jobs.filter(({ isDone }) => !kept.some(isDone));

  for (const { instructions, isDone } of jobs) {
    yield* sql`
      update automations set name = ${name}, instructions = ${instructions}
      where changed_at = created_at and ${sql.in(
        "id",
        kept.filter(isDone).map(({ id }) => id),
      )}
    `;
  }
  for (const { threadId, trigger, instructions } of missing) {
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
