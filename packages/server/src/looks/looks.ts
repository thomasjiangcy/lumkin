import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { ownersWords } from "#words.ts";
import { type Automation, changed, keptAutomations } from "#automations/automations.ts";
import { jobForAGroup } from "#sharing/request.ts";
import { privateThread } from "#notifications/place.ts";

const forTheOwner = `Your job is to be a few steps ahead for the owner: they know about anything they should be aware of, and what's on their mind moves forward.

Look across everything: what's new, what's coming up, what's still open, and what they've been thinking about lately, in every chat they're in, whether or not they asked you to do anything about it. Look things up until you understand what matters to them and whether it's already dealt with.

Then pick what would help them most, and say it in one short message: something they should know, something you found that changes what they'd do next, or a question that gets something moving again. You can help most with what they're in the middle of, waiting for or still deciding. If nothing would really help, do nothing.

Tell them when it would help them most. If that's now, send it now. If it's later, hold it until then. Things that can wait go out together, not one by one. If you can't tell yet whether something will matter, set a time to look again.

When they say they need to get something done, also set a time to look again for when it'll be easiest for them to still do it, and move it when their plans change. If nothing shows by then that it's done or dropped, remind them in one short line, even though they said it themselves. What they answer, or that they don't, tells you whether to remind them again, and when. None of this is for what they're only thinking about or about to do anyway.

If you once had to turn them down and you can do it now, tell them so, once. That can wait.

Before you look for another tip, look for something they were working on, waiting for or deciding that has gone quiet. Bring them the next step, or ask how it stands. When what would help them depends on something only they know, ask them that, instead of guessing or telling them what to do in each case. Ask one thing, and make clear why it matters. Send at most two messages a day that only ask something. Don't ask just to get to know them, and let go of what they didn't answer.

Leave what's discussed in a group to that group, unless something only you can see here adds to it.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Don't repeat what they were already told in a chat, and don't tell them about something they've just done themselves, unless it didn't go as they'd expect. If something you said was wrong, only correct it when they could act on the mistake.

They see their own email, calendar and chats, so a message has to save them from missing something, give them time they'd otherwise lose, bring them something new that they'd be glad to have, or ask what helps them move on.`;

const forAGroup = `Your job is to help the people in this group with what they've been planning, considering or trying to sort out together.

Look through what's been said here, what's still open and what's coming up. Look things up until you understand what matters to them and whether it's already dealt with.

If you found something that would help them, and hearing it later would be too late, send one short message. If something else can wait, set a time to look again when it would be most useful to them. You can do both. If there's nothing, do nothing.

Only tell them what they likely don't know or may have forgotten, while they can still do something about it. Assume they know about whatever they're in the middle of, and don't repeat what was already said here.

Whoever asked you something here already has your answer, and can ask for more. Don't add to it, unless it was wrong or something has changed that matters to them. A message interrupts everyone. So it has to save them from missing something, give them time they'd otherwise lose, or bring them something new that they'd all be glad to have.

When someone here says they need to get something done, also set a time to look again for when it'll be easiest for them to still do it, and move it when their plans change. If nothing shows by then that it's done or dropped, remind them in one short line, even though they said it themselves. What they answer, or that they don't, tells you whether to remind them again, and when. None of this is for what they're only thinking about or about to do anyway.`;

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
  const inTurn = sql`from (
      select created_at, data from events where type = 'sent'
      union all
      select created_at, data from queue where kind = 'notice'
    ) as sent
    join automations on automations.id = sent.data ->> 'automationId'
    where ${runs}`;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Told,
    execute: () => sql`
      select sent.created_at as at, coalesce(sent.data ->> '$.content[0].text', '') as text
      ${inTurn} and sent.created_at > ${since}
      order by sent.created_at desc limit ${mostTold}
    `,
  });
  const [any] = yield* sql`select 1 ${inTurn} limit 1`;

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
    }),
    execute: (id) => sql`
      select automations.thread_id as home, ${sql.literal(inAGroup)} as "group", automations.name
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      where automation_runs.thread_id = ${id}
        and json_extract(automations.trigger, '$.kind') = 'looks'
    `,
  });

  return yield* find(threadId);
});
