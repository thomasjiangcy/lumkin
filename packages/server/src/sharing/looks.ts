import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { Automation } from "#automations/automations.ts";
import { failedInARow } from "#automations/outcomes.ts";
import { startRun } from "#automations/start.ts";
import { sharesWith } from "#held/actions.ts";
import { latestMessages } from "#looks/chats.ts";
import { isLook } from "#looks/looks.ts";
import { nextSetTime } from "#looks/times.ts";
import { ownerName } from "#people.ts";
import { readSettings } from "#settings.ts";
import { isReply, isWorking } from "#thread/states.ts";
import { privateLookRequest } from "./request.ts";

const mostSteps = 10;

export const privateLookIn = Effect.fn("sharing.privateLookIn")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ home: Id, group: Id, groupName: Schema.NullOr(Schema.String) }),
    execute: (id) => sql`
      select automations.thread_id as home, automations.trigger ->> 'group' as "group",
        external_threads.name as groupName
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      left join external_threads on external_threads.thread_id = automations.trigger ->> 'group'
      where automation_runs.thread_id = ${id}
        and automations.trigger ->> 'kind' = 'private-looks'
    `,
  });

  return yield* find(threadId);
});

export const hasLookedEnough = Effect.fn("sharing.hasLookedEnough")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const steps = yield* sql`
    select 1 from events where thread_id = ${threadId} and type = 'model-responded'
    limit ${mostSteps}
  `;

  return steps.length === mostSteps;
});

const lastReply = Effect.fnUntraced(function* (threadId: string, since: number) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly at: number | null }>`
    select max(events.created_at) as at from events
    where events.thread_id = ${threadId} and events.created_at > ${since}
      and ${sql.literal(isReply)} and not ${sql.literal(isWorking("events.thread_id"))}
  `;

  return found?.at ?? undefined;
});

const lookFor = Effect.fnUntraced(function* (
  look: Automation,
  group: Automation,
  zone: string,
  now: number,
) {
  const since = Math.max(look.enabledAt ?? now, look.lastDue ?? 0);
  const shares = yield* sharesWith(group.threadId);
  const changed = shares.filter(
    ({ state, changedAt, action: { until } }) =>
      state === "outdated" && changedAt > since && (until === null || until > changedAt),
  );
  const repliedAt = yield* lastReply(group.threadId, since);
  const again = (yield* failedInARow(look.id)) > 0 ? nextSetTime(since, zone) : undefined;
  const reasons = [
    ...changed.map(({ changedAt }) => changedAt),
    ...(repliedAt === undefined ? [] : [repliedAt]),
    ...(again === undefined || again > now ? [] : [again]),
  ];

  if (reasons.length === 0) {
    return { threads: [], later: [again] };
  }
  const { threadId } = yield* startRun(look.id, Math.max(...reasons), now, {
    text: privateLookRequest({
      now,
      zone,
      owner: (yield* ownerName()) ?? null,
      group: group.chat,
      instructions: look.instructions ?? "",
      shares: shares.filter((share) => !changed.includes(share)),
      changed,
    }),
    recent: yield* latestMessages(group),
  });

  return { threads: [threadId], later: [] };
});

export const lookPrivatelyIfDue = Effect.fn("sharing.lookPrivatelyIfDue")(function* (
  all: ReadonlyArray<Automation>,
  zone: string,
  now: number,
) {
  const { "schedule.unasked": wanted } = yield* readSettings();
  const threads: Array<string> = [];
  const later: Array<number | undefined> = [];

  for (const look of wanted ? all : []) {
    const { trigger } = look;
    const group =
      trigger.kind === "private-looks"
        ? all.find((each) => isLook(each) && each.threadId === trigger.group)
        : undefined;

    if (
      group !== undefined &&
      group.enabledAt !== null &&
      !group.blocked &&
      look.enabledAt !== null &&
      !look.running
    ) {
      const looked = yield* lookFor(look, group, zone, now);

      threads.push(...looked.threads);
      later.push(...looked.later);
    }
  }

  return { threads, later };
});

export const isPrivateLook = (threadId: string) =>
  Effect.map(privateLookIn(threadId), Option.isSome);
