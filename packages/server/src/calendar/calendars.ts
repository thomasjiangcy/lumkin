import { randomUUID } from "node:crypto";

import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Sharing } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { Updates } from "#updates.ts";
import { putNewEventsOn } from "./copies.ts";

export class CantSchedule extends Data.TaggedError("CantSchedule")<{
  readonly why: string;
  readonly unsure?: boolean;
}> {}

const Level = Schema.Literals(["busy", "details", "edit"]);
export type Level = typeof Level.Type;

const Calendar = Schema.Struct({
  id: Id,
  name: Schema.String,
  service: Schema.NullOr(Schema.String),
  account: Schema.NullOr(Schema.String),
  canEdit: Schema.BooleanFromBit,
  addsHere: Schema.BooleanFromBit,
  level: Level,
});
export type Calendar = typeof Calendar.Type;

const Place = Schema.Struct({ id: Id, title: Schema.NullOr(Schema.String) });

export const placeOf = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Place,
    execute: (id) => sql`
      with place as (
        select coalesce((select automations.thread_id from automation_runs
          join automations on automations.id = automation_runs.automation_id
          where automation_runs.thread_id = ${id}), ${id}) as id
      )
      select place.id, external_threads.name as title from place
      left join external_threads on external_threads.thread_id = place.id
    `,
  });

  return yield* find(threadId);
});

export const calendarsIn = Effect.fn("calendar.calendarsIn")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  if (inGroup(yield* kindOf(threadId))) {
    const place = yield* placeOf(threadId);
    const find = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Calendar,
      execute: () => sql`
        select calendars.id, calendars.provider as service, calendars.account,
          calendars.can_edit as canEdit,
          case when calendars.name = calendars.account then 'owner''s own'
            else calendars.name end as name,
          case when calendar_access.level = 'edit' and calendars.can_edit = 0 then 'details'
            else calendar_access.level end as level,
          calendar_access.adds_here is not null as addsHere
        from calendar_access join calendars on calendars.id = calendar_access.calendar_id
        where calendar_access.thread_id = ${place.id}
        order by calendars.main is null, calendars.created_at, calendars.id
      `,
    });

    return yield* find(undefined);
  }
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Calendar,
    execute: () => sql`
      select id, name, provider as service, account, can_edit as canEdit,
        main is not null as addsHere,
        case when can_edit = 1 then 'edit' else 'details' end as level
      from calendars
      order by main is null, created_at, id
    `,
  });

  return yield* find(undefined);
});

const startCalendar = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const place = yield* placeOf(threadId);
  const insert = SqlSchema.findOne({
    Request: Schema.String,
    Result: Schema.Struct({ id: Id }),
    execute: (name) =>
      sql`insert into calendars ${sql.insert({ id: randomUUID(), name, created_at: now })} returning id`,
  });
  const name = place.title ?? "Group";
  const { id } = yield* insert(name);

  yield* sql`insert into calendar_access ${sql.insert({
    calendar_id: id,
    thread_id: place.id,
    level: "edit",
    adds_here: 1,
    created_at: now,
  })}`;

  return {
    id,
    name,
    service: null,
    account: null,
    canEdit: true,
    addsHere: true,
    level: "edit" as const,
  };
});

const Group = Schema.Struct({
  id: Id,
  name: Schema.String,
  started: Schema.BooleanFromBit,
});
export type Group = typeof Group.Type;

export const groups = Effect.fn("calendar.groups")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Group,
    execute: () => sql`
      select thread_id as id, coalesce(name, 'Group') as name,
        exists (select 1 from calendar_access
          where calendar_access.thread_id = external_threads.thread_id
            and adds_here = 1) as started
      from external_threads where audience = 'shared' and blocked_at is null
      order by created_at, id
    `,
  });

  return yield* find(undefined);
});

type Named = { readonly id: string; readonly name: string };

const called = <A extends Named>(all: ReadonlyArray<A>, name: string) => {
  const wanted = name.trim().toLowerCase();

  return all.filter((each) => each.name.toLowerCase() === wanted || each.id === wanted);
};

const only = <A extends Named>(what: string, all: ReadonlyArray<A>, name: string) => {
  const found = called(all, name);
  const [first, ...others] = found;

  return first !== undefined && others.length === 0
    ? Effect.succeed(first)
    : Effect.fail(
        new CantSchedule({
          why:
            first === undefined
              ? `There's no ${what} called ${name} here. There's ${all.map((each) => each.name).join(", ") || "none yet"}.`
              : `More than one ${what} is called ${name}. Give the id of one instead: ${found.map(({ id }) => id).join(", ")}.`,
        }),
      );
};

export const calendarFor = Effect.fn("calendar.calendarFor")(function* (
  threadId: string,
  name?: string,
) {
  const calendars = (yield* calendarsIn(threadId)).filter(({ level }) => level === "edit");

  if (name === undefined) {
    return calendars.find(({ addsHere }) => addsHere) ?? (yield* startCalendar(threadId));
  }
  if (called(calendars, name).length === 0 && !inGroup(yield* kindOf(threadId))) {
    const waiting = called(
      (yield* groups()).filter(({ started }) => !started),
      name,
    );

    if (waiting.length > 0) {
      return yield* startCalendar((yield* only("group", waiting, name)).id);
    }
  }

  return yield* only("calendar", calendars, name);
});

const Access = Schema.Struct({
  calendarId: Id,
  groupId: Id,
  level: Level,
  addsHere: Schema.BooleanFromBit,
});

export const accessGiven = Effect.fn("calendar.accessGiven")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Access,
    execute: () => sql`
      select calendar_id as calendarId, thread_id as groupId, level,
        adds_here is not null as addsHere
      from calendar_access order by created_at, thread_id
    `,
  });

  return yield* find(undefined);
});

interface CalendarShare {
  readonly calendar: string;
  readonly group: string;
  readonly level: Level | "none";
  readonly newEventsHere?: boolean;
}

const checkShare = Effect.fnUntraced(function* (threadId: string, given: CalendarShare) {
  const { level, newEventsHere = false } = given;
  const calendar = yield* only("calendar", yield* calendarsIn(threadId), given.calendar);
  const group = yield* only("group", yield* groups(), given.group);
  const before = (yield* accessGiven()).find(
    ({ calendarId, groupId }) => calendarId === calendar.id && groupId === group.id,
  );

  if (level === "edit" && !calendar.canEdit) {
    return yield* new CantSchedule({
      why: `The owner can only look at ${calendar.name}, not change it, so a group can't either. Give details or busy instead.`,
    });
  }
  if (level !== "edit" && newEventsHere) {
    return yield* new CantSchedule({
      why: "A group can only put new events on a calendar it can edit.",
    });
  }
  if (level !== "edit" && before?.addsHere === true) {
    return yield* new CantSchedule({
      why: `${calendar.name} is where ${group.name}'s new events go, so the group needs to edit it. Give the group another calendar with new_events_here first.`,
    });
  }
  return { calendar, group, before };
});

const reach = (level: Level | undefined) =>
  level === undefined ? -1 : Level.literals.indexOf(level);

export const calendarToAllow = Effect.fn("calendar.toAllow")(function* (
  threadId: string,
  given: CalendarShare,
) {
  const { level, newEventsHere = false } = given;
  const { calendar, group, before } = yield* checkShare(threadId, given);
  const isMore =
    level !== "none" &&
    (reach(level) > reach(before?.level) || (newEventsHere && before?.addsHere !== true));

  return isMore
    ? Option.some<typeof Sharing.Type>({
        what: { kind: "calendar", id: calendar.id, name: calendar.name, level, newEventsHere },
        with: { kind: "group", id: group.id, name: group.name },
      })
    : Option.none();
});

export const shareCalendar = Effect.fn("calendar.share")(function* (
  threadId: string,
  given: CalendarShare,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const { level, newEventsHere = false } = given;

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const { calendar, group } = yield* checkShare(threadId, given);

        if (level === "none") {
          yield* sql`
            delete from calendar_access
            where thread_id = ${group.id} and calendar_id = ${calendar.id}
          `;

          return { calendar, group };
        }
        if (newEventsHere) {
          yield* sql`update calendar_access set adds_here = null where thread_id = ${group.id}`;
        }
        yield* sql`
          insert into calendar_access ${sql.insert({
            thread_id: group.id,
            calendar_id: calendar.id,
            level,
            adds_here: newEventsHere ? 1 : null,
            created_at: now,
          })} on conflict (thread_id, calendar_id) do update set level = excluded.level,
            adds_here = coalesce(excluded.adds_here, calendar_access.adds_here)
        `;

        return { calendar, group };
      }),
    )
    .pipe(Effect.tap(Effect.flatMap(Updates, ({ send }) => send({ type: "calendar-changed" }))));
});

export const groupCalled = Effect.fnUntraced(function* (name: string) {
  return yield* only("group", yield* groups(), name);
});

export const showCalendar = Effect.fn("calendar.show")(function* (
  calendarId: string,
  groupThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into calendar_access ${sql.insert({
      thread_id: groupThreadId,
      calendar_id: calendarId,
      level: "details",
      created_at: yield* Clock.currentTimeMillis,
    })} on conflict (thread_id, calendar_id) do update set level = 'details'
      where level = 'busy'
  `;
});

export const mainCalendar = Effect.fn("calendar.main")(function* (threadId: string, name: string) {
  const sql = yield* SqlClient.SqlClient;
  const calendar = yield* only("calendar", yield* calendarsIn(threadId), name);

  if (!calendar.canEdit) {
    return yield* new CantSchedule({
      why: `The owner can only look at ${calendar.name}, so new events can't go there.`,
    });
  }
  yield* sql.withTransaction(putNewEventsOn(calendar.id));

  return calendar;
});
