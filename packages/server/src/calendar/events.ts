import { randomUUID } from "node:crypto";

import { Clock, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";

import { readSettings, unknownZone } from "#settings.ts";
import { latestAuthor } from "#thread/events.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { calendarFor, calendarsIn, CantSchedule } from "./calendars.ts";
import {
  dayAfter,
  inZone,
  isDay,
  isTime,
  movedEnd,
  spanOf,
  startOfDay,
  type Times,
  today,
  usualEnd,
} from "./times.ts";

const CalendarEvent = Schema.Struct({
  id: Schema.Int,
  calendarId: Schema.Int,
  title: Schema.String,
  starts: Schema.String,
  ends: Schema.String,
  timeZone: Schema.NullOr(Schema.String),
  place: Schema.String,
  notes: Schema.String,
  guest: Schema.NullOr(Schema.String),
});
export type CalendarEvent = typeof CalendarEvent.Type;

export const mostListed = 50;

export const knownZone = Effect.fnUntraced(function* (threadId: number) {
  const zone = (yield* readSettings())["locale.time_zone"];

  return Option.isNone(DateTime.zoneMakeNamed(zone))
    ? yield* new CantSchedule({ why: unknownZone(inGroup(yield* kindOf(threadId))) })
    : zone;
});

const checkTime = (time: string, zone: string) =>
  isTime(time, zone)
    ? Effect.void
    : new CantSchedule({
        why: `${time} isn't a time in ${zone}. Give one like 2026-12-25T15:00, or 2026-12-25 for all day.`,
      });

const timesFrom = Effect.fnUntraced(function* (
  starts: string,
  given: string | undefined,
  zone: string,
  usual: (starts: string, zone: string) => string,
) {
  yield* checkTime(starts, zone);
  yield* checkTime(given ?? starts, zone);
  const ends = given === undefined ? usual(starts, zone) : isDay(given) ? dayAfter(given) : given;

  if (isDay(starts) !== isDay(ends)) {
    return yield* new CantSchedule({
      why: "Give both the start and the end a time, or neither for all day.",
    });
  }
  const times: Times = { starts, ends, timeZone: isDay(starts) ? null : zone };
  const { from, to } = spanOf(times, zone);

  return to < from || (isDay(starts) && to === from)
    ? yield* new CantSchedule({ why: "It ends before it starts." })
    : times;
});

const eventsIn = Effect.fnUntraced(function* (threadId: number, which: Statement.Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const calendars = yield* calendarsIn(threadId);
  const find = SqlSchema.findAll({
    Request: Schema.Array(Schema.Int),
    Result: CalendarEvent,
    execute: (ids) => sql`
      select id, calendar_id as calendarId, title, starts, ends, time_zone as timeZone,
        place, notes,
        (select coalesce((select name from identities where person_id = people.id
            order by identities.id desc limit 1), '')
          from people where people.id = added_by and people.owner is null) as guest
      from calendar_events
      where ${sql.in("calendar_id", ids)} and deleted_at is null and ${which}
    `,
  });

  return {
    calendars,
    events: calendars.length === 0 ? [] : yield* find(calendars.map(({ id }) => id)),
  };
});

const oneEvent = Effect.fnUntraced(function* (threadId: number, id: number) {
  const sql = yield* SqlClient.SqlClient;
  const { events } = yield* eventsIn(threadId, sql`id = ${id}`);
  const [found] = events;

  return (
    found ??
    (yield* new CantSchedule({ why: `There's no event ${id} here. Check with list_events.` }))
  );
});

export const createEvent = Effect.fn("calendar.create")(function* (
  threadId: number,
  given: {
    readonly title: string;
    readonly starts: string;
    readonly ends?: string;
    readonly place?: string;
    readonly notes?: string;
    readonly calendar?: string;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone(threadId);
  const now = yield* Clock.currentTimeMillis;
  const times = yield* timesFrom(given.starts, given.ends, zone, usualEnd);
  const addedBy = yield* latestAuthor(threadId);
  const insert = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (calendarId) => sql`
      insert into calendar_events ${sql.insert({
        calendar_id: calendarId,
        uid: randomUUID(),
        title: given.title,
        starts: times.starts,
        ends: times.ends,
        time_zone: times.timeZone,
        place: given.place ?? "",
        notes: given.notes ?? "",
        added_by: Option.getOrNull(addedBy),
        created_at: now,
        changed_at: now,
      })} returning id
    `,
  });
  const { id } = yield* sql.withTransaction(
    Effect.flatMap(calendarFor(threadId, given.calendar), (calendar) => insert(calendar.id)),
  );

  return yield* oneEvent(threadId, id);
});

export const listEvents = Effect.fn("calendar.list")(function* (
  threadId: number,
  given: { readonly from?: string; readonly to?: string; readonly search?: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone(threadId);
  const first = given.from ?? today(yield* Clock.currentTimeMillis, zone);

  for (const date of [first, given.to ?? first]) {
    if (!isDay(date) || !isTime(date, zone)) {
      return yield* new CantSchedule({ why: `${date} isn't a day. Give one like 2026-12-25.` });
    }
  }
  const from = startOfDay(first, zone);
  const to = given.to === undefined ? Infinity : startOfDay(dayAfter(given.to), zone);
  const earliest = Temporal.PlainDate.from(first).subtract({ days: 2 }).toString();
  const { calendars, events } = yield* eventsIn(threadId, sql`ends >= ${earliest}`);
  const words = (given.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const found = events
    .map((event) => ({ event, span: spanOf(event, zone) }))
    .filter(
      ({ event, span }) =>
        span.from < to &&
        (span.to > from || span.from >= from) &&
        words.every((word) =>
          `${event.title}\n${event.place}\n${event.notes}`.toLowerCase().includes(word),
        ),
    )
    .toSorted((a, b) => a.span.from - b.span.from || a.event.id - b.event.id)
    .map(({ event }) => event);

  return { zone, calendars, events: found.slice(0, mostListed), more: found.length > mostListed };
});

export const changeEvent = Effect.fn("calendar.change")(function* (
  threadId: number,
  id: number,
  given: {
    readonly title?: string;
    readonly starts?: string;
    readonly ends?: string;
    readonly place?: string;
    readonly notes?: string;
    readonly calendar?: string;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone(threadId);
  const before = yield* oneEvent(threadId, id);
  const now = yield* Clock.currentTimeMillis;
  const local = inZone(before, zone);
  const times =
    given.starts === undefined && given.ends === undefined
      ? before
      : yield* timesFrom(given.starts ?? local.starts, given.ends, zone, (starts) =>
          movedEnd(local, starts, zone),
        );
  const calendar =
    given.calendar === undefined
      ? { id: before.calendarId }
      : yield* calendarFor(threadId, given.calendar);

  yield* sql`
    update calendar_events set calendar_id = ${calendar.id},
      title = ${given.title ?? before.title}, place = ${given.place ?? before.place},
      notes = ${given.notes ?? before.notes}, starts = ${times.starts}, ends = ${times.ends},
      time_zone = ${times.timeZone}, changed_at = ${now}
    where id = ${id}
  `;

  return yield* oneEvent(threadId, id);
});

export const deleteEvent = Effect.fn("calendar.delete")(function* (threadId: number, id: number) {
  const sql = yield* SqlClient.SqlClient;
  const { title } = yield* oneEvent(threadId, id);
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update calendar_events set deleted_at = ${now}, changed_at = ${now} where id = ${id}`;

  return title;
});
