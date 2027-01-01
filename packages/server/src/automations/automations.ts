import { randomUUID } from "node:crypto";

import { Clock, Data, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { memberOfPerson } from "#member/of-person.ts";
import { ownerId } from "#people.ts";
import { latestAuthor } from "#thread/events.ts";
import { eventCalled, type Starting, startingIn } from "#calendar/events.ts";
import { inGroup, isPrivate, kindOf } from "#thread/kind.ts";
import { problemWith, ruleFrom, timesOf, wallTime } from "#repeats.ts";
import { ownersZone, readSettings, unknownZone } from "#settings.ts";
import { Updates } from "#updates.ts";
import { isWorking } from "#thread/states.ts";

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
const PrivateLooks = Schema.Struct({ kind: Schema.Literal("private-looks"), group: Id });

export const Trigger = Schema.Union([...AtTimes.members, BeforeEvent, Looks, PrivateLooks]);

const looksByItself = (
  trigger: typeof Trigger.Type,
): trigger is typeof Looks.Type | typeof PrivateLooks.Type =>
  trigger.kind === "looks" || trigger.kind === "private-looks";

const TriggerJson = Schema.fromJsonString(Trigger);
const stored = Schema.encodeSync(TriggerJson);

const Automation = Schema.Struct({
  id: Id,
  threadId: Id,
  name: Schema.NullOr(Schema.String),
  instructions: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  command: Schema.NullOr(Schema.String),
  postsOutput: Schema.NullOr(Schema.BooleanFromBit),
  trigger: TriggerJson,
  enabledAt: Schema.NullOr(Schema.Int),
  lastDue: Schema.NullOr(Schema.Int),
  running: Schema.BooleanFromBit,
  readOnly: Schema.BooleanFromBit,
  madeBy: Schema.Literals(["owner", "lumkin"]),
  askedBy: Schema.NullOr(Id),
  guestAsked: Schema.NullOr(Schema.String),
  chat: Schema.NullOr(Schema.String),
  main: Schema.BooleanFromBit,
  private: Schema.BooleanFromBit,
  blocked: Schema.BooleanFromBit,
  createdAt: Schema.Int,
  audience: Schema.NullOr(Schema.Literals(["private", "shared"])),
  provider: Schema.NullOr(Schema.String),
  groupName: Schema.NullOr(Schema.String),
});
export type Automation = typeof Automation.Type;

export class CantAutomate extends Data.TaggedError("CantAutomate")<{ readonly why: string }> {}

const isFinished = `(
  json_extract(automations.trigger, '$.kind') = 'time' and exists (
    select 1 from automation_runs where automation_runs.automation_id = automations.id
      and automation_runs.due_at >= json_extract(automations.trigger, '$.start')
  )
)`;

export const keptAutomations = Effect.fn("automations.kept")(function* (alsoFinished = false) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Automation,
    execute: () => sql`
      select automations.id, automations.thread_id as threadId, automations.name,
        automations.instructions, automations.message, automations.command, automations.posts_output as postsOutput, automations.trigger,
        automations.enabled_at as enabledAt, automations.read_only as readOnly, automations.made_by as madeBy,
        automations.asked_by as askedBy,
        (select coalesce((select identities.name from identities where person_id = people.id
            order by identities.created_at desc, identities.id limit 1), '')
          from people where people.id = automations.asked_by and people.owner is null) as guestAsked,
        (select max(due_at) from automation_runs
          where automation_runs.automation_id = automations.id) as lastDue,
        coalesce((select coalesce(latest.outcome = 'running', latest.thread_id is not null
            and ${sql.literal(isWorking("latest.thread_id"))})
          from automation_runs latest where latest.automation_id = automations.id
          order by latest.created_at desc limit 1), 0) as running,
        external_threads.name as chat,
        threads.main is not null as main, ${sql.literal(isPrivate)} as private,
        external_threads.blocked_at is not null as blocked,
        automations.created_at as createdAt,
        external_threads.audience, external_threads.provider,
        (select looked.name from external_threads as looked
          where looked.thread_id = automations.trigger ->> 'group') as groupName
      from automations
      join threads on threads.id = automations.thread_id
      left join external_threads on external_threads.thread_id = automations.thread_id
      where automations.deleted_at is null
        ${alsoFinished ? sql`` : sql`and not ${sql.literal(isFinished)}`}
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

const nextIn = (trigger: typeof Trigger.Type, zone: string, after: number) => {
  if (trigger.kind !== "repeat") {
    return undefined;
  }
  try {
    return timesOf(trigger, zone).after(after);
  } catch {
    return undefined;
  }
};

export const timesIn = (trigger: typeof Trigger.Type, zone: string, from: number) => {
  const second = nextIn(trigger, zone, from);

  return second === undefined ? [from] : [from, second];
};

interface Due {
  readonly due?: number;
  readonly next?: number;
  readonly lost?: true;
}

export const dueIn = (
  { trigger, enabledAt, lastDue }: Pick<Scheduled, "trigger" | "enabledAt" | "lastDue">,
  zone: string,
  now: number,
): Due => {
  if (enabledAt === null || trigger.kind === "before-event" || looksByItself(trigger)) {
    return {};
  }
  const since = Math.max(enabledAt, lastDue ?? enabledAt);

  if (trigger.kind === "time") {
    const { start } = trigger;

    return start <= since ? {} : start <= now ? { due: start } : { next: start };
  }
  try {
    const times = timesOf(trigger, zone);
    const last = times.upTo(now);
    const next = times.after(now);

    return {
      ...(last === undefined || last <= since ? {} : { due: last }),
      ...(next === undefined ? {} : { next }),
    };
  } catch {
    return { lost: true };
  }
};

export const changed = Effect.flatMap(Updates, ({ send }) => send({ type: "automations-changed" }));

const allowedAsker = Effect.fnUntraced(function* (threadId: string) {
  const author = Option.getOrUndefined(yield* latestAuthor(threadId));

  if (author === undefined || author === (yield* ownerId())) {
    return author;
  }
  return inGroup(yield* kindOf(threadId)) && (yield* memberOfPerson(author)) !== undefined
    ? author
    : undefined;
});

const whoAsks = Effect.fnUntraced(function* (threadId: string) {
  return (
    (yield* allowedAsker(threadId)) ??
    (yield* new CantAutomate({
      why: "Only people here who have a Lumkin of their own can do that, and whoever asked doesn't. Tell them so, and that someone here who has one can ask instead.",
    }))
  );
});

const localTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

export const timeFrom = Effect.fnUntraced(function* (threadId: string, at: string) {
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

export const isForLooks = ({ trigger, madeBy }: Automation) =>
  looksByItself(trigger) || (trigger.kind === "time" && madeBy === "lumkin");

const homeOf = Effect.fnUntraced(function* (runThreadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly threadId: string }>`
    select automations.thread_id as threadId from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where automation_runs.thread_id = ${runThreadId}
  `;

  return found?.threadId;
});

const automationsIn = Effect.fnUntraced(function* (threadId: string, alsoFinished = false) {
  const all = yield* keptAutomations(alsoFinished);
  const kind = yield* kindOf(threadId);

  if (kind === "automation") {
    return all.filter(({ trigger }) => !looksByItself(trigger));
  }

  if (kind === "shared-automation") {
    const home = yield* homeOf(threadId);

    return all.filter((each) => each.threadId === home && !looksByItself(each.trigger));
  }

  return kind === "main"
    ? all
    : all.filter(
        (automation) =>
          automation.threadId === threadId || (kind === "private" && automation.private),
      );
});

export const calledBy = ({ name, message }: Pick<Automation, "name" | "message">) =>
  name ?? (message === null || message === "" ? "The reminder" : `“${message}”`);

export const listScheduled = Effect.fn("automations.list")(function* (threadId: string) {
  const all = yield* automationsIn(threadId);
  const look = all.find(({ trigger }) => trigger.kind === "looks");

  if (look !== undefined && (yield* allowedAsker(threadId)) === undefined) {
    return yield* new CantAutomate({
      why: `Only people here who have a Lumkin of their own can see all of it, and whoever asked doesn't. Anyone here can still have you stop writing here by yourself: pause ${look.id} with schedule__update_automation.`,
    });
  }
  yield* whoAsks(threadId);

  return all;
});

const oneIn = Effect.fnUntraced(function* (threadId: string, id: string) {
  const all = yield* automationsIn(threadId, true);
  const found = all.find((automation) => automation.id === id);

  if (found === undefined) {
    const known = (yield* automationsIn(threadId))
      .map((each) => `${each.id} (${calledBy(each)})`)
      .join(", ");

    return yield* new CantAutomate({
      why: `There's nothing set up with the id ${id} here. There's ${known || "nothing"}.`,
    });
  }

  return found;
});

type Timing = { readonly at: string; readonly repeats?: string };

type Does = Pick<Automation, "name" | "instructions" | "message">;
type New = Does &
  Partial<Pick<Automation, "command" | "postsOutput" | "readOnly" | "madeBy" | "askedBy">>;

export const save = Effect.fnUntraced(function* (
  threadId: string,
  { readOnly = false, madeBy = "owner", askedBy = null, postsOutput = null, ...does }: New,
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
        asked_by: askedBy,
        posts_output: postsOutput === null ? null : Number(postsOutput),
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
  const askedBy = yield* whoAsks(threadId);
  const start = yield* timeFrom(threadId, at);

  return yield* save(
    threadId,
    { ...does, askedBy },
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
  const askedBy = yield* whoAsks(threadId);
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
    { name: null, instructions: null, message: given.message ?? "", askedBy },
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

export const createScript = Effect.fn("automations.createScript")(
  (
    threadId: string,
    {
      name,
      purpose,
      command,
      postsOutput,
      ...timing
    }: Timing & {
      readonly name: string;
      readonly purpose: string;
      readonly command: string;
      readonly postsOutput: boolean;
    },
  ) =>
    create(threadId, { name, instructions: purpose, message: null, command, postsOutput }, timing),
);

type Changes = Partial<Timing> & { readonly paused?: boolean };
type Timed = Automation & { readonly trigger: AtTimes };

const inTransaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect));

const resave = Effect.fnUntraced(function* (after: Automation) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update automations set name = ${after.name}, instructions = ${after.instructions},
      message = ${after.message}, command = ${after.command},
      posts_output = ${after.postsOutput === null ? null : Number(after.postsOutput)}, trigger = ${stored(after.trigger)},
      enabled_at = ${after.enabledAt}, changed_at = ${yield* Clock.currentTimeMillis}
    where id = ${after.id}
  `;
  yield* changed;

  return after;
});

export const pause = Effect.fnUntraced(function* (after: Pick<Automation, "id" | "enabledAt">) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update automations set enabled_at = ${after.enabledAt} where id = ${after.id}`;
  yield* changed;
});

const update = Effect.fnUntraced(function* (
  threadId: string,
  before: Timed,
  does: Does & Partial<Pick<Automation, "command" | "postsOutput">>,
  given: Changes,
) {
  if (isForLooks(before) && given.repeats !== undefined) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} is a time you set to look again, so it can't repeat.`,
    });
  }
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
              : (nextIn(before.trigger, zone, now) ?? now)),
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

const updatedWith = ({ message, command }: Automation) =>
  message !== null
    ? "schedule__update_reminder"
    : command !== null
      ? "schedule__update_script"
      : "schedule__update_automation";

export const updateReminder = Effect.fn("automations.updateReminder")(function* (
  threadId: string,
  id: string,
  { message, ...given }: Changes & { readonly message?: string },
) {
  yield* whoAsks(threadId);
  const before = yield* oneIn(threadId, id);
  const { trigger } = before;

  if (before.message === null || looksByItself(trigger)) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} isn't a reminder, so use ${updatedWith(before)}.`,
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
}, inTransaction);

export const updateAutomation = Effect.fn("automations.update")(function* (
  threadId: string,
  id: string,
  {
    name,
    instructions,
    ...given
  }: Changes & { readonly name?: string; readonly instructions?: string },
) {
  const onlyPauses =
    name === undefined &&
    instructions === undefined &&
    given.at === undefined &&
    given.repeats === undefined;
  const all = yield* automationsIn(threadId);

  if (!onlyPauses || !all.some((each) => each.id === id && each.trigger.kind === "looks")) {
    yield* whoAsks(threadId);
  }
  const before = yield* oneIn(threadId, id);

  if (before.message !== null) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} is a reminder, so use schedule__update_reminder.`,
    });
  }
  if (before.command !== null) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} is a script, so use schedule__update_script.`,
    });
  }
  const { trigger } = before;

  if (trigger.kind === "before-event") {
    return yield* Effect.die(new Error("Only reminders come before events"));
  }
  if (looksByItself(trigger)) {
    if (given.at !== undefined || given.repeats !== undefined) {
      return yield* new CantAutomate({
        why: `${calledBy(before)} is you looking by yourself, so it can't be given a time.`,
      });
    }
    const paused = given.paused ?? before.enabledAt === null;
    const enabledAt = paused ? null : (before.enabledAt ?? (yield* Clock.currentTimeMillis));
    const after = { ...before, enabledAt };

    if (onlyPauses) {
      yield* pause(after);

      return after;
    }

    return yield* resave({
      ...after,
      name: name ?? before.name,
      instructions: instructions ?? before.instructions,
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
}, inTransaction);

export const updateScript = Effect.fn("automations.updateScript")(function* (
  threadId: string,
  id: string,
  {
    name,
    purpose,
    command,
    postsOutput,
    ...given
  }: Changes & {
    readonly name?: string;
    readonly purpose?: string;
    readonly command?: string;
    readonly postsOutput?: boolean;
  },
) {
  yield* whoAsks(threadId);
  const before = yield* oneIn(threadId, id);
  const { trigger } = before;

  if (before.command === null || (trigger.kind !== "time" && trigger.kind !== "repeat")) {
    return yield* new CantAutomate({
      why: `${calledBy(before)} isn't a script, so use ${updatedWith(before)}.`,
    });
  }

  return yield* update(
    threadId,
    { ...before, trigger },
    {
      name: name ?? before.name,
      instructions: purpose ?? before.instructions,
      message: null,
      command: command ?? before.command,
      postsOutput: postsOutput ?? before.postsOutput,
    },
    given,
  );
}, inTransaction);

export const updateEventReminder = Effect.fn("automations.updateEventReminder")(function* (
  threadId: string,
  id: string,
  given: { readonly minutes?: number; readonly message?: string; readonly paused?: boolean },
) {
  yield* whoAsks(threadId);
  const before = yield* oneIn(threadId, id);
  const { trigger } = before;

  if (trigger.kind !== "before-event") {
    return yield* new CantAutomate({
      why: `${calledBy(before)} isn't for before an event, so use ${updatedWith(before)}.`,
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
}, inTransaction);

export const remove = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update automations set deleted_at = ${now}, changed_at = ${now} where id = ${id}`;
  yield* changed;
});

export const deleteScheduled = Effect.fn("automations.delete")(function* (
  threadId: string,
  id: string,
) {
  yield* whoAsks(threadId);
  const found = yield* oneIn(threadId, id);

  if (looksByItself(found.trigger)) {
    return yield* new CantAutomate({
      why: `${calledBy(found)} can't be deleted, only paused. Pause it with schedule__update_automation instead.`,
    });
  }
  yield* remove(id);

  return calledBy(found);
}, inTransaction);
