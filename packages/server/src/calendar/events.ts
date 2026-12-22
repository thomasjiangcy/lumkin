import { Clock, Data, DateTime, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { readSettings, unknownZone } from "#settings.ts";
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
  title: Schema.String,
  starts: Schema.String,
  ends: Schema.String,
  timeZone: Schema.NullOr(Schema.String),
  place: Schema.String,
  notes: Schema.String,
});
export type CalendarEvent = typeof CalendarEvent.Type;

export class CantSchedule extends Data.TaggedError("CantSchedule")<{ readonly why: string }> {}

export const mostListed = 50;

export const knownZone = Effect.gen(function* () {
  const zone = (yield* readSettings())["locale.time_zone"];

  return Option.isNone(DateTime.zoneMakeNamed(zone))
    ? yield* new CantSchedule({ why: unknownZone })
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
  const ends = given ?? usual(starts, zone);
  yield* checkTime(ends, zone);

  if (isDay(starts) !== isDay(ends)) {
    return yield* new CantSchedule({
      why: "Give both the start and the end a time, or neither for all day.",
    });
  }
  const times: Times = { starts, ends, timeZone: isDay(starts) ? null : zone };
  const { from, to } = spanOf(times, zone);

  return to < from ? yield* new CantSchedule({ why: "It ends before it starts." }) : times;
});

const oneEvent = Effect.fnUntraced(function* (id: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: CalendarEvent,
    execute: (id) => sql`
      select id, title, starts, ends, time_zone as timeZone, place, notes
      from calendar_events where id = ${id} and deleted_at is null
    `,
  });

  return yield* Option.match(yield* find(id), {
    onNone: () => new CantSchedule({ why: `There's no event ${id}. Check with list_events.` }),
    onSome: Effect.succeed,
  });
});

export const createEvent = Effect.fn("calendar.create")(function* (given: {
  readonly title: string;
  readonly starts: string;
  readonly ends?: string;
  readonly place?: string;
  readonly notes?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone;
  const now = yield* Clock.currentTimeMillis;
  const times = yield* timesFrom(given.starts, given.ends, zone, usualEnd);
  const event = { title: given.title, place: given.place ?? "", notes: given.notes ?? "" };
  const insert = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`
      insert into calendar_events ${sql.insert({
        ...event,
        starts: times.starts,
        ends: times.ends,
        time_zone: times.timeZone,
        created_at: now,
        changed_at: now,
      })} returning id
    `,
  });
  const { id } = yield* insert(undefined);

  return { id, ...event, ...times };
});

export const listEvents = Effect.fn("calendar.list")(function* (given: {
  readonly from?: string;
  readonly to?: string;
  readonly search?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone;
  const first = given.from ?? today(yield* Clock.currentTimeMillis, zone);

  for (const date of [first, given.to ?? first]) {
    if (!isDay(date) || !isTime(date, zone)) {
      return yield* new CantSchedule({ why: `${date} isn't a day. Give one like 2026-12-25.` });
    }
  }
  const from = startOfDay(first, zone);
  const to = given.to === undefined ? Infinity : startOfDay(dayAfter(given.to), zone);
  const earliest = Temporal.PlainDate.from(first).subtract({ days: 2 }).toString();
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: CalendarEvent,
    execute: () => sql`
      select id, title, starts, ends, time_zone as timeZone, place, notes
      from calendar_events where deleted_at is null and ends >= ${earliest}
    `,
  });
  const words = (given.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const found = (yield* find(undefined))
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

  return { zone, events: found.slice(0, mostListed), more: found.length > mostListed };
});

export const changeEvent = Effect.fn("calendar.change")(function* (
  id: number,
  given: {
    readonly title?: string;
    readonly starts?: string;
    readonly ends?: string;
    readonly place?: string;
    readonly notes?: string;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone;
  const before = yield* oneEvent(id);
  const now = yield* Clock.currentTimeMillis;
  const local = inZone(before, zone);
  const times =
    given.starts === undefined && given.ends === undefined
      ? before
      : yield* timesFrom(given.starts ?? local.starts, given.ends, zone, (starts) =>
          movedEnd(local, starts, zone),
        );
  const after: CalendarEvent = {
    id,
    title: given.title ?? before.title,
    place: given.place ?? before.place,
    notes: given.notes ?? before.notes,
    starts: times.starts,
    ends: times.ends,
    timeZone: times.timeZone,
  };

  yield* sql`
    update calendar_events set title = ${after.title}, place = ${after.place},
      notes = ${after.notes}, starts = ${after.starts}, ends = ${after.ends},
      time_zone = ${after.timeZone}, changed_at = ${now}
    where id = ${id}
  `;

  return after;
});

export const deleteEvent = Effect.fn("calendar.delete")(function* (id: number) {
  const sql = yield* SqlClient.SqlClient;
  const { title } = yield* oneEvent(id);
  const now = yield* Clock.currentTimeMillis;

  yield* sql`update calendar_events set deleted_at = ${now}, changed_at = ${now} where id = ${id}`;

  return title;
});
