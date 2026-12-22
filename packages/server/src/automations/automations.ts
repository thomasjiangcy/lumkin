import { Clock, Data, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { ownerId } from "#people.ts";
import { latestAuthor } from "#thread/events.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { problemWith, ruleFrom, timesOf, wallTime } from "#repeats.ts";
import { readSettings, unknownZone } from "#settings.ts";
import { Updates } from "#updates.ts";

export const Trigger = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("time"), start: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("repeat"), start: Schema.String, rule: Schema.String }),
]);

const TriggerJson = Schema.fromJsonString(Trigger);
const stored = Schema.encodeSync(TriggerJson);

const Automation = Schema.Struct({
  id: Schema.Int,
  threadId: Schema.Int,
  name: Schema.NullOr(Schema.String),
  instructions: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  trigger: TriggerJson,
  enabledAt: Schema.NullOr(Schema.Int),
  lastDue: Schema.NullOr(Schema.Int),
  running: Schema.BooleanFromBit,
  chat: Schema.NullOr(Schema.String),
  main: Schema.BooleanFromBit,
  audience: Schema.NullOr(Schema.Literals(["private", "shared"])),
  provider: Schema.NullOr(Schema.String),
});
export type Automation = typeof Automation.Type;

export class CantAutomate extends Data.TaggedError("CantAutomate")<{ readonly why: string }> {}

export const keptAutomations = Effect.fn("automations.kept")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Automation,
    execute: () => sql`
      select automations.id, automations.thread_id as threadId, automations.name,
        automations.instructions, automations.message, automations.trigger,
        automations.enabled_at as enabledAt,
        (select max(due_at) from automation_runs
          where automation_runs.automation_id = automations.id) as lastDue,
        coalesce((select latest.thread_id is not null
            and (exists (select 1 from queue where queue.thread_id = latest.thread_id)
              or coalesce((select type from events where events.thread_id = latest.thread_id
                order by events.id desc limit 1), '') <> ${turnFinished})
          from automation_runs latest where latest.automation_id = automations.id
          order by latest.id desc limit 1), 0) as running,
        (select json_extract(payload, '$.chat.title') from external_messages
          where external_thread_id = external_threads.id and direction = 'in'
          order by external_messages.id desc limit 1) as chat,
        threads.main is not null as main,
        external_threads.audience, external_threads.provider
      from automations
      join threads on threads.id = automations.thread_id
      left join external_threads on external_threads.thread_id = automations.thread_id
      where automations.deleted_at is null
      order by automations.id
    `,
  });

  return yield* find(undefined);
});

type Scheduled = Pick<Automation, "trigger" | "enabledAt" | "lastDue">;

export const dueIn = (
  { trigger, enabledAt, lastDue }: Scheduled,
  zone: string,
  now: number,
): { readonly due?: number; readonly next?: number } => {
  if (enabledAt === null) {
    return {};
  }
  const since = Math.max(enabledAt, lastDue ?? enabledAt);

  if (trigger.kind === "time") {
    const { start } = trigger;

    return start <= since ? {} : start <= now ? { due: start } : { next: start };
  }
  const times = timesOf(trigger, zone);
  const last = times.upTo(now);
  const next = times.after(now);

  return {
    ...(last === undefined || last <= since ? {} : { due: last }),
    ...(next === undefined ? {} : { next }),
  };
};

export const ownersZone = Effect.map(
  readSettings(),
  (settings) => settings["locale.time_zone"] || "UTC",
);

const changed = Effect.flatMap(Updates, ({ send }) => send({ type: "automations-changed" }));

const onlyOwner = Effect.fnUntraced(function* (threadId: number) {
  const asked = yield* latestAuthor(threadId);

  if (Option.getOrUndefined(asked) !== (yield* ownerId())) {
    return yield* new CantAutomate({
      why: "Only the owner can do that, and someone else asked. Tell them so.",
    });
  }
});

const localTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

const timeFrom = Effect.fnUntraced(function* (threadId: number, at: string) {
  const zone = (yield* readSettings())["locale.time_zone"];

  if (Option.isNone(DateTime.zoneMakeNamed(zone))) {
    return yield* new CantAutomate({
      why: unknownZone(inGroup(yield* kindOf(threadId))),
    });
  }
  const time = localTime.test(at)
    ? DateTime.makeZoned(`${at}:00Z`, { timeZone: zone, adjustForTimeZone: true })
    : Option.none();

  if (Option.isNone(time) || !DateTime.formatIsoOffset(time.value).startsWith(at)) {
    return yield* new CantAutomate({
      why: `${at} isn't a time in ${zone}. Give one like 2026-12-25T09:00.`,
    });
  }
  const start = DateTime.toEpochMillis(time.value);

  if (start <= (yield* Clock.currentTimeMillis)) {
    return yield* new CantAutomate({ why: `${at} has passed. Give a time that's still to come.` });
  }

  return start;
});

const minutes = (time: Temporal.PlainDateTime) => time.toString({ smallestUnit: "minute" });

const repeating = Effect.fnUntraced(function* (start: string, given: string) {
  const rule = ruleFrom(given);
  const problem = problemWith({ start, rule }, yield* ownersZone, yield* Clock.currentTimeMillis);

  return problem === undefined
    ? { kind: "repeat" as const, start, rule }
    : yield* new CantAutomate({ why: `Can't repeat by ${given}: ${problem}.` });
});

const automationsIn = Effect.fnUntraced(function* (threadId: number) {
  const all = yield* keptAutomations();

  return (yield* kindOf(threadId)) === "main"
    ? all
    : all.filter((automation) => automation.threadId === threadId);
});

export const calledBy = ({ name, message }: Pick<Automation, "name" | "message">) =>
  name ?? `“${message ?? ""}”`;

export const listScheduled = Effect.fn("automations.list")(function* (threadId: number) {
  yield* onlyOwner(threadId);

  return yield* automationsIn(threadId);
});

const oneIn = Effect.fnUntraced(function* (threadId: number, id: number) {
  const all = yield* automationsIn(threadId);
  const found = all.find((automation) => automation.id === id);

  if (found === undefined) {
    const known = all.map((each) => `${each.id} (${calledBy(each)})`).join(", ");

    return yield* new CantAutomate({
      why: `There's nothing set up with the id ${id} here. There's ${known || "nothing"}.`,
    });
  }

  return found;
});

type Timing = { readonly at: string; readonly repeats?: string };

const create = Effect.fnUntraced(function* (
  threadId: number,
  does: Pick<Automation, "name" | "instructions" | "message">,
  { at, repeats }: Timing,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* onlyOwner(threadId);
  const start = yield* timeFrom(threadId, at);
  const trigger: typeof Trigger.Type =
    repeats === undefined ? { kind: "time", start } : yield* repeating(at, repeats);
  const now = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: TriggerJson,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (trigger) =>
      sql`insert into automations ${sql.insert({
        thread_id: threadId,
        ...does,
        trigger,
        enabled_at: now,
        created_at: now,
        changed_at: now,
      })} returning id`,
  });
  const { id } = yield* insert(trigger);

  yield* changed;

  return { id, trigger, enabledAt: now, lastDue: null };
});

export const createReminder = Effect.fn("automations.createReminder")(
  (threadId: number, { message, ...timing }: Timing & { readonly message: string }) =>
    create(threadId, { name: null, instructions: null, message }, timing),
);

export const createAutomation = Effect.fn("automations.create")(
  (
    threadId: number,
    {
      name,
      instructions,
      ...timing
    }: Timing & { readonly name: string; readonly instructions: string },
  ) => create(threadId, { name, instructions, message: null }, timing),
);

type Changes = Partial<Timing> & { readonly paused?: boolean };

const update = Effect.fnUntraced(function* (
  threadId: number,
  before: Automation,
  does: Pick<Automation, "name" | "instructions" | "message">,
  given: Changes,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownersZone;
  const moved = given.at === undefined ? undefined : yield* timeFrom(threadId, given.at);
  const rule =
    given.repeats ?? (before.trigger.kind === "repeat" ? before.trigger.rule : undefined);
  const retimed = given.at !== undefined || given.repeats !== undefined;
  const trigger: typeof Trigger.Type = !retimed
    ? before.trigger
    : rule === undefined || rule === ""
      ? {
          kind: "time",
          start:
            moved ??
            (before.trigger.kind === "time"
              ? before.trigger.start
              : (timesOf(before.trigger, zone).after(now) ?? now)),
        }
      : yield* repeating(
          given.at ??
            (before.trigger.kind === "repeat"
              ? before.trigger.start
              : minutes(wallTime(before.trigger.start, zone))),
          rule,
        );
  const paused = given.paused ?? before.enabledAt === null;
  const enabledAt = paused ? null : before.enabledAt === null || retimed ? now : before.enabledAt;
  const after = { ...before, trigger, enabledAt };
  const { due, next } = dueIn(after, zone, now);

  if (!paused && due === undefined && next === undefined) {
    return yield* new CantAutomate({
      why: `The time ${calledBy(before)} was for has passed, so give a new one with at.`,
    });
  }

  yield* sql`
    update automations set name = ${does.name}, instructions = ${does.instructions},
      message = ${does.message}, trigger = ${stored(after.trigger)},
      enabled_at = ${enabledAt}, changed_at = ${now}
    where id = ${before.id}
  `;
  yield* changed;

  return { ...after, ...does };
});

export const updateReminder = Effect.fn("automations.updateReminder")(function* (
  threadId: number,
  id: number,
  { message, ...given }: Changes & { readonly message?: string },
) {
  yield* onlyOwner(threadId);
  const before = yield* oneIn(threadId, id);

  if (before.message === null) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} isn't a reminder, so use update_automation.`,
    });
  }

  return yield* update(
    threadId,
    before,
    { name: null, instructions: null, message: message ?? before.message },
    given,
  );
});

export const updateAutomation = Effect.fn("automations.update")(function* (
  threadId: number,
  id: number,
  {
    name,
    instructions,
    ...given
  }: Changes & { readonly name?: string; readonly instructions?: string },
) {
  yield* onlyOwner(threadId);
  const before = yield* oneIn(threadId, id);

  if (before.message !== null) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} is a reminder, so use update_reminder.`,
    });
  }

  return yield* update(
    threadId,
    before,
    {
      name: name ?? before.name,
      instructions: instructions ?? before.instructions,
      message: null,
    },
    given,
  );
});

export const deleteScheduled = Effect.fn("automations.delete")(function* (
  threadId: number,
  id: number,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* onlyOwner(threadId);
  const found = yield* oneIn(threadId, id);
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update automations set deleted_at = ${now}, changed_at = ${now} where id = ${id}`;
  yield* changed;

  return calledBy(found);
});
