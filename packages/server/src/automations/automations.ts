import { randomUUID } from "node:crypto";

import { Clock, Data, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { ownerId } from "#people.ts";
import { latestAuthor } from "#thread/events.ts";
import { eventCalled, type Starting, startingIn } from "#calendar/events.ts";
import { inGroup, isPrivate, kindOf } from "#thread/kind.ts";
import { problemWith, ruleFrom, timesOf, wallTime } from "#repeats.ts";
import { readSettings, unknownZone } from "#settings.ts";
import { Updates } from "#updates.ts";

const AtTimes = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("time"), start: Schema.Int }),
  Schema.Struct({ kind: Schema.Literal("repeat"), start: Schema.String, rule: Schema.String }),
]);
type AtTimes = typeof AtTimes.Type;

const BeforeEvent = Schema.Struct({
  kind: Schema.Literal("before-event"),
  minutes: Schema.Int,
  events: Schema.NullOr(Schema.Array(Id)),
});

const Looks = Schema.Struct({ kind: Schema.Literal("looks") });

export const Trigger = Schema.Union([...AtTimes.members, BeforeEvent, Looks]);

const TriggerJson = Schema.fromJsonString(Trigger);
const stored = Schema.encodeSync(TriggerJson);

const Automation = Schema.Struct({
  id: Id,
  threadId: Id,
  name: Schema.NullOr(Schema.String),
  instructions: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  trigger: TriggerJson,
  enabledAt: Schema.NullOr(Schema.Int),
  lastDue: Schema.NullOr(Schema.Int),
  running: Schema.BooleanFromBit,
  readOnly: Schema.BooleanFromBit,
  madeBy: Schema.Literals(["owner", "lumkin"]),
  chat: Schema.NullOr(Schema.String),
  main: Schema.BooleanFromBit,
  private: Schema.BooleanFromBit,
  createdAt: Schema.Int,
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
        automations.enabled_at as enabledAt, automations.read_only as readOnly, automations.made_by as madeBy,
        (select max(due_at) from automation_runs
          where automation_runs.automation_id = automations.id) as lastDue,
        coalesce((select latest.thread_id is not null
            and (exists (select 1 from queue where queue.thread_id = latest.thread_id)
              or coalesce((select type from events where events.thread_id = latest.thread_id
                order by events.seq desc limit 1), '') <> ${turnFinished})
          from automation_runs latest where latest.automation_id = automations.id
          order by latest.created_at desc limit 1), 0) as running,
        (select json_extract(payload, '$.chat.title') from external_messages
          where external_thread_id = external_threads.id and direction = 'in'
          order by external_messages.seq desc limit 1) as chat,
        threads.main is not null as main, ${sql.literal(isPrivate)} as private,
        automations.created_at as createdAt,
        external_threads.audience, external_threads.provider
      from automations
      join threads on threads.id = automations.thread_id
      left join external_threads on external_threads.thread_id = automations.thread_id
      where automations.deleted_at is null
      order by automations.created_at, automations.id
    `,
  });

  return yield* find(undefined);
});

export const onlyReads = Effect.fn("automations.onlyReads")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly readOnly: number }>`
    select automations.read_only as readOnly from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where automation_runs.thread_id = ${threadId}
  `;

  return found?.readOnly === 1;
});

type Scheduled = Pick<Automation, "id" | "trigger" | "enabledAt" | "lastDue" | "threadId">;

const day = 86_400_000;

export const causeOf = ({ id, on }: Starting["event"]) => `event:${id}:${on ?? ""}`;

export const eventsDue = Effect.fn("automations.eventsDue")(function* (
  { id, trigger, enabledAt, threadId }: Omit<Scheduled, "lastDue">,
  zone: string,
  now: number,
  ahead: number = day,
) {
  if (trigger.kind !== "before-event" || enabledAt === null) {
    return { due: [], next: undefined };
  }
  const sql = yield* SqlClient.SqlClient;
  const before = trigger.minutes * 60_000;
  const reminded = yield* sql<{ readonly dueAt: number; readonly cause: string }>`
    select due_at as dueAt, cause from automation_runs
    where automation_id = ${id} and due_at > ${now - before}
  `;
  const starting = (yield* startingIn(
    threadId,
    trigger.events,
    now,
    now + before + ahead,
    zone,
  )).map((each) => ({ ...each, dueAt: each.from - before }));

  return {
    due: starting.filter(
      ({ dueAt, event }) =>
        dueAt <= now &&
        (dueAt > enabledAt || event.changedAt > enabledAt) &&
        !reminded.some((each) => each.dueAt === dueAt && each.cause === causeOf(event)),
    ),
    next: starting.find(({ dueAt }) => dueAt > now),
  };
});

export const dueIn = (
  { trigger, enabledAt, lastDue }: Pick<Scheduled, "trigger" | "enabledAt" | "lastDue">,
  zone: string,
  now: number,
): { readonly due?: number; readonly next?: number } => {
  if (enabledAt === null || trigger.kind === "before-event" || trigger.kind === "looks") {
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

export const changed = Effect.flatMap(Updates, ({ send }) => send({ type: "automations-changed" }));

const onlyOwner = Effect.fnUntraced(function* (threadId: string) {
  const asked = yield* latestAuthor(threadId);

  if (Option.getOrUndefined(asked) !== (yield* ownerId())) {
    return yield* new CantAutomate({
      why: "Only the owner can do that, and someone else asked. Tell them so.",
    });
  }
});

const localTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

const timeFrom = Effect.fnUntraced(function* (threadId: string, at: string) {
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

export const isForLooks = ({ trigger, private: isPrivate, madeBy }: Automation) =>
  trigger.kind === "looks" || (trigger.kind === "time" && isPrivate && madeBy === "lumkin");

const automationsIn = Effect.fnUntraced(function* (threadId: string) {
  const all = yield* keptAutomations();
  const kind = yield* kindOf(threadId);

  if (kind === "automation") {
    return all.filter(({ trigger }) => trigger.kind !== "looks");
  }

  return kind === "main"
    ? all
    : all.filter(
        (automation) =>
          automation.threadId === threadId || (kind === "private" && isForLooks(automation)),
      );
});

export const calledBy = ({ name, message }: Pick<Automation, "name" | "message">) =>
  name ?? (message === null || message === "" ? "The reminder" : `“${message}”`);

export const listScheduled = Effect.fn("automations.list")(function* (threadId: string) {
  yield* onlyOwner(threadId);

  return yield* automationsIn(threadId);
});

const oneIn = Effect.fnUntraced(function* (threadId: string, id: string) {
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

type Does = Pick<Automation, "name" | "instructions" | "message">;
type New = Does & Partial<Pick<Automation, "readOnly" | "madeBy">>;

const save = Effect.fnUntraced(function* (
  threadId: string,
  { readOnly = false, madeBy = "owner", ...does }: New,
  trigger: typeof Trigger.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: TriggerJson,
    Result: Schema.Struct({ id: Id }),
    execute: (trigger) =>
      sql`insert into automations ${sql.insert({
        id: randomUUID(),
        thread_id: threadId,
        ...does,
        read_only: readOnly ? 1 : 0,
        made_by: madeBy,
        trigger,
        enabled_at: now,
        created_at: now,
        changed_at: now,
      })} returning id`,
  });
  const { id } = yield* insert(trigger);

  yield* changed;

  return { id, threadId, trigger, enabledAt: now, lastDue: null };
});

const create = Effect.fnUntraced(function* (threadId: string, does: New, { at, repeats }: Timing) {
  yield* onlyOwner(threadId);
  const start = yield* timeFrom(threadId, at);

  return yield* save(
    threadId,
    does,
    repeats === undefined ? { kind: "time", start } : yield* repeating(at, repeats),
  );
});

export const farthest = 366 * day;

const checkInTime = Effect.fnUntraced(function* (
  threadId: string,
  minutes: number,
  events: ReadonlyArray<string>,
) {
  const now = yield* Clock.currentTimeMillis;
  const trigger = { kind: "before-event" as const, minutes, events };
  const { next } = yield* eventsDue(
    { id: randomUUID(), trigger, enabledAt: now, threadId },
    yield* ownersZone,
    now,
    farthest,
  );

  if (next === undefined) {
    return yield* new CantAutomate({
      why: "That event has no start far enough ahead to be reminded that long before it. Give fewer minutes, or tell the owner.",
    });
  }
});

export const createEventReminder = Effect.fn("automations.createEventReminder")(function* (
  threadId: string,
  given: { readonly minutes: number; readonly event?: string; readonly message?: string },
) {
  yield* onlyOwner(threadId);
  const events = given.event === undefined ? null : [given.event];

  if (given.event !== undefined) {
    if ((yield* eventCalled(threadId, given.event)) === undefined) {
      return yield* new CantAutomate({
        why: `There's no event ${given.event} here. Check with calendar__list_events.`,
      });
    }
    yield* checkInTime(threadId, given.minutes, [given.event]);
  }

  return yield* save(
    threadId,
    { name: null, instructions: null, message: given.message ?? "" },
    { kind: "before-event", minutes: given.minutes, events },
  );
});

export const createReminder = Effect.fn("automations.createReminder")(
  (threadId: string, { message, ...timing }: Timing & { readonly message: string }) =>
    create(threadId, { name: null, instructions: null, message }, timing),
);

export const createAutomation = Effect.fn("automations.create")(
  (
    threadId: string,
    {
      name,
      instructions,
      readOnly,
      ...timing
    }: Timing & {
      readonly name: string;
      readonly instructions: string;
      readonly readOnly: boolean;
    },
  ) => create(threadId, { name, instructions, message: null, readOnly }, timing),
);

type Changes = Partial<Timing> & { readonly paused?: boolean };
type Timed = Automation & { readonly trigger: AtTimes };

const resave = Effect.fnUntraced(function* (after: Automation) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update automations set name = ${after.name}, instructions = ${after.instructions},
      message = ${after.message}, trigger = ${stored(after.trigger)},
      enabled_at = ${after.enabledAt}, changed_at = ${yield* Clock.currentTimeMillis}
    where id = ${after.id}
  `;
  yield* changed;

  return after;
});

const update = Effect.fnUntraced(function* (
  threadId: string,
  before: Timed,
  does: Does,
  given: Changes,
) {
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownersZone;
  const moved = given.at === undefined ? undefined : yield* timeFrom(threadId, given.at);
  const rule =
    given.repeats ?? (before.trigger.kind === "repeat" ? before.trigger.rule : undefined);
  const retimed = given.at !== undefined || given.repeats !== undefined;
  const trigger: AtTimes = !retimed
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

  return yield* resave({ ...after, ...does });
});
export const updateReminder = Effect.fn("automations.updateReminder")(function* (
  threadId: string,
  id: string,
  { message, ...given }: Changes & { readonly message?: string },
) {
  yield* onlyOwner(threadId);
  const before = yield* oneIn(threadId, id);
  const { trigger } = before;

  if (before.message === null || trigger.kind === "looks") {
    return yield* new CantAutomate({
      why: `${calledBy(before)} isn't a reminder, so use schedule__update_automation.`,
    });
  }

  if (trigger.kind === "before-event") {
    return yield* new CantAutomate({
      why: `Reminder ${id} is for before an event, so use schedule__update_event_reminder.`,
    });
  }

  return yield* update(
    threadId,
    { ...before, trigger },
    { name: null, instructions: null, message: message ?? before.message },
    given,
  );
});

export const updateAutomation = Effect.fn("automations.update")(function* (
  threadId: string,
  id: string,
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
      why: `${calledBy(before)} is a reminder, so use schedule__update_reminder.`,
    });
  }
  const { trigger } = before;

  if (trigger.kind === "before-event") {
    return yield* Effect.die(new Error("Only reminders come before events"));
  }
  if (trigger.kind === "looks") {
    if (given.at !== undefined || given.repeats !== undefined) {
      return yield* new CantAutomate({
        why: `${calledBy(before)} is you looking across everything, so it can't be given a time.`,
      });
    }
    const paused = given.paused ?? before.enabledAt === null;

    return yield* resave({
      ...before,
      name: name ?? before.name,
      instructions: instructions ?? before.instructions,
      enabledAt: paused ? null : (before.enabledAt ?? (yield* Clock.currentTimeMillis)),
    });
  }

  return yield* update(
    threadId,
    { ...before, trigger },
    {
      name: name ?? before.name,
      instructions: instructions ?? before.instructions,
      message: null,
    },
    given,
  );
});

export const updateEventReminder = Effect.fn("automations.updateEventReminder")(function* (
  threadId: string,
  id: string,
  given: { readonly minutes?: number; readonly message?: string; readonly paused?: boolean },
) {
  yield* onlyOwner(threadId);
  const before = yield* oneIn(threadId, id);
  const { trigger } = before;

  if (trigger.kind !== "before-event") {
    return yield* new CantAutomate({
      why: `${calledBy(before)} isn't for before an event, so use ${before.message === null ? "schedule__update_automation" : "schedule__update_reminder"}.`,
    });
  }
  const now = yield* Clock.currentTimeMillis;
  const minutes = given.minutes ?? trigger.minutes;
  const paused = given.paused ?? before.enabledAt === null;

  if (trigger.events !== null && !paused && given.minutes !== undefined) {
    yield* checkInTime(before.threadId, minutes, trigger.events);
  }

  return yield* resave({
    ...before,
    message: given.message ?? before.message,
    trigger: { ...trigger, minutes },
    enabledAt: paused
      ? null
      : before.enabledAt === null || given.minutes !== undefined
        ? now
        : before.enabledAt,
  });
});

const remove = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update automations set deleted_at = ${now}, changed_at = ${now} where id = ${id}`;
  yield* changed;
});

export const deleteScheduled = Effect.fn("automations.delete")(function* (
  threadId: string,
  id: string,
) {
  yield* onlyOwner(threadId);
  const found = yield* oneIn(threadId, id);

  if (found.trigger.kind === "looks") {
    return yield* new CantAutomate({
      why: `${calledBy(found)} can't be deleted, only paused. Pause it with schedule__update_automation instead.`,
    });
  }
  yield* remove(id);

  return calledBy(found);
});

const mostOwn = 10;

export const upcomingHere = Effect.fn("automations.upcomingHere")(function* (threadId: string) {
  const zone = yield* ownersZone;
  const now = yield* Clock.currentTimeMillis;

  return (yield* keptAutomations()).filter((automation) => {
    const { due, next } = dueIn(automation, zone, now);

    return (
      automation.threadId === threadId &&
      automation.trigger.kind !== "looks" &&
      (automation.enabledAt === null ||
        automation.trigger.kind === "before-event" ||
        due !== undefined ||
        next !== undefined)
    );
  });
});

const ownUpcoming = (threadId: string) =>
  Effect.map(upcomingHere(threadId), (all) => all.filter(({ madeBy }) => madeBy === "lumkin"));

const ownCalled = Effect.fnUntraced(function* (threadId: string, id: string) {
  const own = yield* ownUpcoming(threadId);
  const found = own.find((automation) => automation.id === id);

  return (
    found ??
    (yield* new CantAutomate({
      why: `You can only change or cancel what you made that's still to come: ${own.map(({ id }) => id).join(", ") || "nothing"}.`,
    }))
  );
});

type Work = { readonly name: string; readonly instructions: string; readonly at: string };

export const createOwn = Effect.fn("automations.createOwn")(function* (
  threadId: string,
  { name, instructions, at }: Work,
) {
  if ((yield* ownUpcoming(threadId)).length >= mostOwn) {
    return yield* new CantAutomate({
      why: `You already have ${mostOwn} set up in this thread. Change or cancel one instead.`,
    });
  }

  return yield* save(
    threadId,
    { name, instructions, message: null, readOnly: true, madeBy: "lumkin" },
    { kind: "time", start: yield* timeFrom(threadId, at) },
  );
});

export const updateOwn = Effect.fn("automations.updateOwn")(function* (
  threadId: string,
  id: string,
  given: Partial<Work>,
) {
  const before = yield* ownCalled(threadId, id);
  const { trigger } = before;

  if (trigger.kind === "before-event" || trigger.kind === "looks") {
    return yield* Effect.die(new Error("This one has no time"));
  }

  return yield* update(
    threadId,
    { ...before, trigger },
    {
      name: given.name ?? before.name,
      instructions: given.instructions ?? before.instructions,
      message: null,
    },
    given.at === undefined ? {} : { at: given.at },
  );
});

export const cancelOwn = Effect.fn("automations.cancelOwn")(function* (
  threadId: string,
  id: string,
) {
  yield* remove((yield* ownCalled(threadId, id)).id);
});

const mostLookTimes = 20;

const timesToLook = Effect.fnUntraced(function* () {
  const now = yield* Clock.currentTimeMillis;

  return (yield* keptAutomations()).filter(
    (automation) =>
      isForLooks(automation) &&
      automation.instructions !== null &&
      automation.enabledAt !== null &&
      automation.trigger.kind === "time" &&
      automation.trigger.start > now,
  );
});

export const createTimeToLook = Effect.fn("automations.createTimeToLook")(function* (
  threadId: string,
  { name, instructions, at }: Work,
) {
  if ((yield* timesToLook()).length >= mostLookTimes) {
    return yield* new CantAutomate({
      why: `You've already set ${mostLookTimes} times to look again. Cancel one first.`,
    });
  }

  return yield* save(
    threadId,
    { name, instructions, message: null, readOnly: true, madeBy: "lumkin" },
    { kind: "time", start: yield* timeFrom(threadId, at) },
  );
});

export const cancelTimeToLook = Effect.fn("automations.cancelTimeToLook")(function* (id: string) {
  const all = yield* timesToLook();

  if (!all.some((each) => each.id === id)) {
    return yield* new CantAutomate({
      why: `There's no such time to look again. There's ${all.map((each) => each.id).join(", ") || "nothing"}.`,
    });
  }
  yield* remove(id);
});

export const holdMessage = Effect.fn("automations.holdMessage")(
  (threadId: string, message: string, until: number) =>
    save(
      threadId,
      { name: null, instructions: null, message, readOnly: true, madeBy: "lumkin" },
      { kind: "time", start: until },
    ),
);
