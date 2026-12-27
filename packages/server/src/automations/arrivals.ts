import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ownerId } from "#people.ts";
import { ownersWords } from "#words.ts";
import { type Automation, changed, keptAutomations } from "./automations.ts";

const instructions = `Go through what's new for the owner, and tell them only what they'd want to hear from you. They also see their email and calendar themselves, so a message from you has to save them from missing something, or give them time they'd otherwise lose. Stay silent about what they've shown they don't want, and what's clearly of no use to them. When you're not sure, tell them, in a few words.

Before you decide, open what might matter and search for what explains it: whether they did it themselves, whether it's been sorted out since, whether several are about the same thing.

Then send one short message with everything worth telling, or none. Say what matters, not what each one says. Only bring something up again when what they should do has changed.`;

export const introduction = `You've never written to them by yourself about this. If you do now, also say in one short sentence that you go through their new email and calendar changes and speak up only when something matters, and that they can ask you to stop or tell you what to leave out.`;

const trigger = JSON.stringify({ kind: "arrivals" });

export const forArrivals = Effect.map(keptAutomations(), (all) =>
  all.find((automation) => automation.trigger.kind === "arrivals"),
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

export const setUpForArrivals = Effect.fn("automations.setUpForArrivals")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const name = (yield* ownersWords).arrivalsName;
  const found = yield* forArrivals;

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

const onArrivals = "json_extract(automations.trigger, '$.kind') = 'arrivals'";

export const lastLook = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [latest] = yield* sql<{ readonly dueAt: number | null }>`
    select max(due_at) as dueAt from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where ${sql.literal(onArrivals)}
  `;

  return latest?.dueAt ?? 0;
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
      where ${sql.literal(onArrivals)} and automation_messages.created_at > ${since}
      order by automation_messages.seq desc limit ${mostTold}
    `,
  });
  const [any] = yield* sql`
    select 1 from automation_messages
    join automation_runs on automation_runs.id = automation_messages.run_id
    join automations on automations.id = automation_runs.automation_id
    where ${sql.literal(onArrivals)} limit 1
  `;

  return { told: (yield* find(undefined)).toReversed(), first: any === undefined };
});

export const startedByArrivals = Effect.fn("automations.startedByArrivals")(function* (
  threadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql`
    select 1 from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where automation_runs.thread_id = ${threadId} and ${sql.literal(onArrivals)}
  `;

  return found !== undefined;
});
