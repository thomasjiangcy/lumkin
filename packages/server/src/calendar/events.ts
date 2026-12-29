import { randomUUID } from "node:crypto";

import { Clock, DateTime, Effect, Option } from "effect";
import { SqlClient, type Statement } from "effect/sql";

import { endingByDay, problemWith, ruleFrom } from "#repeats.ts";
import { readSettings, unknownZone } from "#settings.ts";
import { latestAuthor } from "#thread/events.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { Updates } from "#updates.ts";
import { calendarFor, calendarsIn, CantSchedule } from "./calendars.ts";
import { type Asked, editing, previewing } from "./edits.ts";
import { linesOf, type Repeats } from "./recurrence.ts";
import {
  type Kept,
  keptIn,
  type Occurrence,
  occurrenceOn,
  type Row,
  seriesOf,
  single,
} from "./rows.ts";
import { type Response, serviceNames, type Visibility } from "./services.ts";
import {
  dateOn,
  datesOf,
  type Series,
  setsDays,
  shiftBetween,
  splitAt,
  startingOnItsDays,
  timesOn,
} from "./series.ts";
import {
  dayAfter,
  inZone,
  isDay,
  isTime,
  localTo,
  movedEnd,
  shown,
  spanOf,
  startOfDay,
  type Times,
  today,
  usualEnd,
} from "./times.ts";

export type Which = "this" | "following" | "all";

type Details = {
  readonly title?: string;
  readonly starts?: string;
  readonly ends?: string;
  readonly place?: string;
  readonly notes?: string;
  readonly busy?: boolean;
  readonly visibility?: Visibility;
  readonly calendar?: string;
  readonly repeats?: string;
  readonly timeZone?: string;
};

type Chosen = { readonly on?: string; readonly which?: Which };

export const mostListed = 50;

export const knownZone = Effect.fnUntraced(function* (threadId: string) {
  const zone = (yield* readSettings())["locale.time_zone"];

  return Option.isNone(DateTime.zoneMakeNamed(zone))
    ? yield* new CantSchedule({ why: unknownZone(inGroup(yield* kindOf(threadId))) })
    : zone;
});

const zoneFor = Effect.fnUntraced(function* (threadId: string, given: string | undefined) {
  const owners = yield* knownZone(threadId);

  return given !== undefined && Option.isNone(DateTime.zoneMakeNamed(given))
    ? yield* new CantSchedule({
        why: `There's no time zone called ${given}. Give one like America/New_York.`,
      })
    : (given ?? owners);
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

const repeatingFrom = Effect.fnUntraced(function* (times: Times, given: string) {
  const zone = times.timeZone ?? "UTC";
  const repeat = { start: times.starts, rule: ruleFrom(given) };
  const problem = problemWith(repeat, zone, spanOf(times, zone).from - 1);

  return problem === undefined
    ? startingOnItsDays({ ...times, rule: endingByDay(repeat, zone), skipped: [] })
    : yield* new CantSchedule({ why: `Can't repeat by ${given}: ${problem}.` });
});

const oneEvent = Effect.fnUntraced(function* (threadId: string, id: string) {
  const sql = yield* SqlClient.SqlClient;
  const group = inGroup(yield* kindOf(threadId));
  const { calendars, kept } = yield* keptIn(threadId, sql`id = ${id}`);
  const found = kept.find(
    ({ event }) =>
      !(group && event.visibility === "private") &&
      calendars.some(({ id, level }) => id === event.calendarId && level === "edit"),
  );

  return (
    found ??
    (yield* new CantSchedule({
      why: `There's no event ${id} here that you can change. Check with calendar__list_events.`,
    }))
  );
});

const recurrenceOf = ({ timeZone }: Times, repeats: Repeats | null) =>
  JSON.stringify(linesOf(repeats, timeZone));

type Repeating = Times & { readonly repeats: Repeats | null };

const nextTwo = Effect.fnUntraced(function* (threadId: string, id: string, from?: string) {
  const kept = yield* oneEvent(threadId, id);
  const series = seriesOf(kept.event);

  return series === undefined
    ? [single(kept.event)]
    : datesOf(series, from)
        .filter((date) => kept.changes.get(date)?.status !== "cancelled")
        .take(2)
        .map((date) => occurrenceOn(kept, date))
        .toArray();
});

const changed = Effect.flatMap(Updates, ({ send }) => send({ type: "calendar-changed" }));

type NewRow = Repeating & {
  readonly id: string;
  readonly calendarId: string;
  readonly uid: string;
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly busy: boolean;
  readonly visibility: Visibility;
  readonly addedBy: string | null;
  readonly guests: Row["guests"];
  readonly videoLink: string;
};

const insertEvent = Effect.fnUntraced(function* (row: NewRow) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
      insert into calendar_events ${sql.insert({
        id: row.id,
        calendar_id: row.calendarId,
        uid: row.uid,
        title: row.title,
        starts: row.starts,
        ends: row.ends,
        time_zone: row.timeZone,
        recurrence: recurrenceOf(row, row.repeats),
        guests: JSON.stringify(row.guests),
        video_link: row.videoLink,
        place: row.place,
        notes: row.notes,
        busy: row.busy ? 1 : 0,
        visibility: row.visibility,
        added_by: row.addedBy,
        created_at: now,
        changed_at: now,
      })}
  `;
});

export type NewEvent = Details & {
  readonly title: string;
  readonly starts: string;
  readonly calendarId?: string;
};

const calendarOf = Effect.fnUntraced(function* (
  threadId: string,
  { calendarId, calendar }: NewEvent,
) {
  if (calendarId === undefined) {
    return yield* calendarFor(threadId, calendar);
  }
  const found = (yield* calendarsIn(threadId)).find(
    ({ id, level }) => id === calendarId && level === "edit",
  );

  return found ?? (yield* new CantSchedule({ why: "That calendar isn't here any more." }));
});

const adding = Effect.fnUntraced(function* (threadId: string, id: string, given: NewEvent) {
  const zone = yield* zoneFor(threadId, given.timeZone);
  const times = yield* timesFrom(given.starts, given.ends, zone, usualEnd);
  const series = given.repeats === undefined ? null : yield* repeatingFrom(times, given.repeats);
  const addedBy = Option.getOrNull(yield* latestAuthor(threadId));
  const uid = randomUUID();

  return Effect.gen(function* () {
    const calendar = yield* calendarOf(threadId, given);

    yield* insertEvent({
      ...(series ?? times),
      repeats: series,
      id,
      calendarId: calendar.id,
      uid,
      title: given.title,
      place: given.place ?? "",
      notes: given.notes ?? "",
      busy: given.busy ?? true,
      visibility: given.visibility ?? "default",
      addedBy,
      guests: [],
      videoLink: "",
    });

    return { id, on: null };
  });
});

export const createEvent = Effect.fn("calendar.create")(function* (
  threadId: string,
  given: NewEvent,
  asked: Asked = {},
) {
  const id = randomUUID();

  yield* editing(threadId, [id], asked, yield* adding(threadId, id, given));
  yield* changed;

  return yield* nextTwo(threadId, id);
});

export const previewNew = Effect.fn("calendar.previewNew")(function* (
  threadId: string,
  given: NewEvent,
  asked: Asked,
) {
  const id = randomUUID();

  return yield* previewing(threadId, [id], asked, yield* adding(threadId, id, given));
});

export const previewGuests = Effect.fn("calendar.previewGuests")(function* (
  threadId: string,
  id: string,
  given: Chosen,
  asked: Asked,
) {
  const zone = yield* knownZone(threadId);

  return yield* previewing(
    threadId,
    [id],
    { ...asked, emailGuests: true },
    Effect.gen(function* () {
      const kept = yield* oneEvent(threadId, id);
      const series = seriesOf(kept.event);

      if (series === undefined) {
        return { id, on: null };
      }
      const { on, which } = yield* pick(kept, series, given.on, given.which);

      if (which === "following") {
        return yield* new CantSchedule({
          why: "Guests can be added to this date or to all of them, not to the following ones.",
        });
      }
      if (which === "this") {
        yield* changeOne(kept, on, {}, zone, "confirmed");
      }
      return { id, on: which === "this" ? on : null };
    }),
  );
});

const occurrencesIn = (
  kept: Kept,
  from: number,
  to: number,
  zone: string,
  most = mostListed + 1,
) => {
  const during = (times: Times) => {
    const span = spanOf(times, zone);

    return span.from < to && (span.to > from || span.from >= from);
  };
  const series = seriesOf(kept.event);

  if (series === undefined) {
    return during(kept.event) ? [single(kept.event)] : [];
  }
  const { from: starts, to: ends } = spanOf(series, zone);
  const local = (time: number) => localTo(time, series.timeZone ?? zone);
  const usual = datesOf(
    series,
    shown(local(from - (ends - starts)).subtract({ days: 1 })),
    to === Infinity ? undefined : shown(local(to).add({ days: 1 })),
  )
    .filter((date) => !kept.changes.has(date))
    .map((date) => occurrenceOn(kept, date))
    .filter(during)
    .take(most);
  const changed = kept.changes
    .values()
    .filter((change) => change.status !== "cancelled" && during(change))
    .flatMap(({ originalStart }) =>
      originalStart === null ? [] : [occurrenceOn(kept, originalStart)],
    );

  return [...usual, ...changed];
};

const onlyBusy = (event: Occurrence): Occurrence => ({
  ...event,
  title: "",
  place: "",
  notes: "",
  addedByName: null,
  guests: [],
  videoLink: "",
  rule: null,
  hidden: true,
});

const seenIn = Effect.fnUntraced(function* (
  threadId: string,
  which: Statement.Fragment,
  from: number,
  to: number,
  zone: string,
) {
  const { calendars, shown, kept } = yield* keptIn(threadId, which);
  const group = inGroup(yield* kindOf(threadId));
  const levels = new Map(calendars.map(({ id, level }) => [id, level]));

  const places = new Map(calendars.map(({ id }, index) => [id, index]));
  const seen = kept
    .flatMap((each) => occurrencesIn(each, from, to, zone))
    .map((event) =>
      shown.has(event.id)
        ? event
        : levels.get(event.calendarId) === "busy" && event.visibility !== "public"
          ? onlyBusy({ ...event, visibility: "default" })
          : group && event.visibility === "private"
            ? onlyBusy(event)
            : event,
    )
    .filter((event) => event.busy || !event.hidden)
    .toSorted(
      (a, b) =>
        Number(a.hidden) - Number(b.hidden) ||
        (places.get(a.calendarId) ?? 0) - (places.get(b.calendarId) ?? 0),
    );
  const sameMeeting = Map.groupBy(seen, (event) => `${event.uid} ${spanOf(event, zone).from}`);

  return {
    calendars,
    events: sameMeeting
      .values()
      .flatMap((same) => same.slice(0, 1))
      .toArray(),
  };
});

export type Starting = { readonly event: Occurrence; readonly from: number; readonly to: number };

export const startingIn = Effect.fn("calendar.startingIn")(function* (
  threadId: string,
  ids: ReadonlyArray<string> | null,
  after: number,
  upTo: number,
  zone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { events } = yield* seenIn(
    threadId,
    ids === null ? sql`busy = 1` : sql.in("id", ids),
    after,
    upTo + 1,
    zone,
  );

  return events
    .filter((event) => !event.hidden && (ids !== null || event.busy))
    .map((event): Starting => ({ event, ...spanOf(event, zone) }))
    .filter(({ from }) => from > after)
    .toSorted((a, b) => a.from - b.from || a.event.title.localeCompare(b.event.title));
});

export const seesEvent = Effect.fn("calendar.seesEvent")(function* (
  groupThreadId: string,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { calendars, shown, kept } = yield* keptIn(groupThreadId, sql`id = ${id}`);

  return kept.some(
    ({ event }) =>
      shown.has(id) ||
      event.visibility === "public" ||
      (event.visibility !== "private" &&
        calendars.some(({ id, level }) => id === event.calendarId && level !== "busy")),
  );
});

export const eventCalled = Effect.fn("calendar.eventCalled")(function* (
  threadId: string,
  id: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { kept } = yield* keptIn(threadId, sql`id = ${id}`);

  return kept[0]?.event.title;
});

export const listEvents = Effect.fn("calendar.list")(function* (
  threadId: string,
  given: {
    readonly from?: string;
    readonly to?: string;
    readonly search?: ReadonlyArray<string>;
  },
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
  const { calendars, events } = yield* seenIn(
    threadId,
    sql`(ends >= ${earliest} or recurrence <> '[]')`,
    from,
    to,
    zone,
  );
  const wanted = (given.search ?? [])
    .map((phrase) => phrase.toLowerCase().split(/\s+/).filter(Boolean))
    .filter((words) => words.length > 0);
  const group = inGroup(yield* kindOf(threadId));
  const said = ({ title, place, notes, guests }: Occurrence) =>
    [title, place, notes, ...(group ? [] : guests.flatMap(({ email, name }) => [name, email]))]
      .join("\n")
      .toLowerCase();
  const found = events
    .filter((event) => {
      const text = said(event);

      return (
        wanted.length === 0 || wanted.some((words) => words.every((word) => text.includes(word)))
      );
    })
    .map((event) => ({ event, at: spanOf(event, zone).from }))
    .toSorted((a, b) => a.at - b.at || a.event.title.localeCompare(b.event.title))
    .map(({ event }) => event);

  return { zone, calendars, events: found.slice(0, mostListed), more: found.length > mostListed };
});

const spelled = (time: number, zone: string) =>
  localTo(time, zone).toString({ smallestUnit: "second" }).replace("T", " ");

export const everyDate = Effect.fn("calendar.everyDate")(function* (
  threadId: string,
  zone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = localTo(yield* Clock.currentTimeMillis, zone).toZonedDateTime(zone);
  const from = now.subtract({ years: 2 }).epochMilliseconds;
  const to = now.add({ years: 2 }).epochMilliseconds;
  const { calendars, kept } = yield* keptIn(threadId, sql`1 = 1`);
  const nameOf = yield* serviceNames;
  const byId = new Map(calendars.map((calendar) => [calendar.id, calendar]));

  return kept
    .flatMap((each) =>
      seriesOf(each.event) === undefined
        ? [single(each.event)]
        : occurrencesIn(each, from, to, zone, 2000),
    )
    .map((event) => {
      const span = spanOf(event, zone);
      const { name = "", service = null } = byId.get(event.calendarId) ?? {};

      return {
        id: event.id,
        on_date: event.on,
        title: event.title,
        starts: spelled(span.from, zone),
        ends: spelled(span.to, zone),
        all_day: event.timeZone === null ? 1 : 0,
        calendar: name,
        service: service === null ? null : nameOf(service),
        place: event.place,
        notes: event.notes,
        repeats: event.rule,
        added_by: event.addedByName ?? "owner",
        busy: event.busy ? 1 : 0,
        visibility: event.visibility,
      };
    });
});

const pick = Effect.fnUntraced(function* (
  { event }: Kept,
  series: Series,
  on: string | undefined,
  which: Which | undefined,
) {
  if (which === undefined || on === undefined) {
    return yield* new CantSchedule({
      why: `${event.title} repeats, so say which: this, following or all, with the date calendar__list_events gives after on. Ask them if it isn't clear.`,
    });
  }
  const date = isDay(on) || isTime(on, "UTC") ? dateOn(series, on) : undefined;

  return date === undefined
    ? yield* new CantSchedule({
        why: `${event.title} isn't on ${on}. Give the date calendar__list_events gives after on.`,
      })
    : { on: date, which };
});

const changeOne = Effect.fnUntraced(function* (
  kept: Kept,
  on: string,
  given: Details,
  zone: string,
  status: "confirmed" | "cancelled",
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  if (
    given.calendar !== undefined ||
    given.repeats !== undefined ||
    given.visibility !== undefined
  ) {
    return yield* new CantSchedule({
      why: "Only following or all can change its calendar, its visibility or how it repeats.",
    });
  }
  const before = occurrenceOn(kept, on);
  const times = yield* retimed(before, given, zone);

  yield* sql`
    insert into calendar_events ${sql.insert({
      id: randomUUID(),
      calendar_id: kept.event.calendarId,
      uid: kept.event.uid,
      series_id: kept.event.id,
      original_start: on,
      title: given.title ?? before.title,
      starts: times.starts,
      ends: times.ends,
      time_zone: times.timeZone,
      status,
      place: given.place ?? before.place,
      notes: given.notes ?? before.notes,
      busy: (given.busy ?? before.busy) ? 1 : 0,
      visibility: before.visibility,
      added_by: kept.event.addedBy,
      created_at: now,
      changed_at: now,
    })} on conflict (series_id, original_start) do update set
      title = excluded.title, starts = excluded.starts, ends = excluded.ends,
      time_zone = excluded.time_zone, status = excluded.status, place = excluded.place,
      notes = excluded.notes, busy = excluded.busy, changed_at = excluded.changed_at
  `;
});

const retimed = (before: Times, given: Details, zone: string) => {
  const local = inZone(before, zone);

  return given.starts === undefined && given.ends === undefined
    ? Effect.succeed<Times>(given.timeZone === undefined ? before : local)
    : timesFrom(given.starts ?? local.starts, given.ends, zone, (starts) =>
        movedEnd(local, starts, zone),
      );
};

const saveEvent = Effect.fnUntraced(function* (
  { id, calendarId }: Row,
  threadId: string,
  details: Pick<Row, "title" | "place" | "notes" | "busy" | "visibility">,
  times: Repeating,
  calendar: string | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const to = calendar === undefined ? { id: calendarId } : yield* calendarFor(threadId, calendar);

  yield* sql`
    update calendar_events set title = ${details.title}, place = ${details.place}, notes = ${details.notes},
      busy = ${details.busy ? 1 : 0}, visibility = ${details.visibility}, starts = ${times.starts},
      ends = ${times.ends}, time_zone = ${times.timeZone},
      recurrence = ${recurrenceOf(times, times.repeats)}, changed_at = ${now}
    where id = ${id}
  `;
  if (to.id !== calendarId) {
    yield* sql`
      update calendar_events set calendar_id = ${to.id}, external_id = null, etag = null
      where id = ${id} or series_id = ${id}
    `;
  }
});

const changeSeries = Effect.fnUntraced(function* (
  threadId: string,
  { event, changes }: Kept,
  series: Series,
  on: string,
  given: Details,
  zone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const times = yield* retimed(timesOn(series, on), given, zone);

  if ((times.timeZone === null) !== (series.timeZone === null)) {
    return yield* new CantSchedule({
      why: "A repeating event can't switch between all day and set times. Delete it and add it again.",
    });
  }
  const moved = series.timeZone === null ? times : inZone(times, given.timeZone ?? series.timeZone);
  const shift = shiftBetween(
    on,
    given.starts === undefined && given.timeZone === undefined ? on : moved.starts,
  );

  if (shift.days !== 0 && given.repeats === undefined && setsDays(series.rule)) {
    return yield* new CantSchedule({
      why: `It repeats by ${series.rule}, so give repeats too, with its new days.`,
    });
  }
  const start = timesOn(moved, shift.move(series.starts));
  const following = (dates: ReadonlyArray<string>, rule: string) => {
    const whole = { ...start, rule, skipped: [] };

    return dates.map(shift.move).filter((date) => dateOn(whole, date) === date);
  };
  const repeated =
    given.repeats === undefined
      ? { ...start, rule: series.rule }
      : ruleFrom(given.repeats) === ""
        ? null
        : yield* repeatingFrom(start, given.repeats);
  const after: Repeating =
    repeated === null
      ? { ...moved, repeats: null }
      : {
          ...repeated,
          repeats: {
            rule: repeated.rule,
            skipped: following(series.skipped, repeated.rule),
          },
        };
  const details = {
    title: given.title ?? event.title,
    place: given.place ?? event.place,
    notes: given.notes ?? event.notes,
    busy: given.busy ?? event.busy,
    visibility: given.visibility ?? event.visibility,
  };

  yield* saveEvent(event, threadId, details, after, given.calendar);

  const ordered = [...changes].toSorted(([a], [b]) =>
    shift.days > 0 ? b.localeCompare(a) : a.localeCompare(b),
  );

  for (const [original, change] of ordered) {
    const date = shift.move(original);
    const stays =
      after.repeats !== null &&
      dateOn({ ...after, ...after.repeats }, date) === date &&
      !(original === on && (given.starts !== undefined || given.ends !== undefined));

    if (!stays) {
      yield* sql`delete from calendar_events where id = ${change.id}`;
      continue;
    }
    const usual = timesOn(series, original);
    const kept =
      change.starts === usual.starts && change.ends === usual.ends ? timesOn(after, date) : change;

    yield* sql`
      update calendar_events set original_start = ${date}, starts = ${kept.starts},
        ends = ${kept.ends}, time_zone = ${kept.timeZone},
        title = ${change.title === event.title ? details.title : change.title},
        place = ${change.place === event.place ? details.place : change.place},
        notes = ${change.notes === event.notes ? details.notes : change.notes},
        busy = ${(change.busy === event.busy ? details.busy : change.busy) ? 1 : 0},
        visibility = ${given.visibility ?? change.visibility},
        changed_at = ${now}
      where id = ${change.id}
    `;
  }

  return moved.starts;
});

const endBefore = Effect.fnUntraced(function* (
  { event, changes }: Kept,
  on: string,
  repeats: Repeats,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
    update calendar_events set recurrence = ${recurrenceOf(event, repeats)}, changed_at = ${now}
    where id = ${event.id}
  `;

  return new Map([...changes].filter(([original]) => original >= on));
});

type New = { readonly id: string; readonly uid: string };

const splitSeries = Effect.fnUntraced(function* (
  kept: Kept,
  series: Series,
  on: string,
  { id, uid }: New,
) {
  const sql = yield* SqlClient.SqlClient;
  const split = splitAt(series, on);

  if (split === undefined) {
    return { kept, series };
  }
  const later: Series = { ...timesOn(series, on), ...split.later };
  const changes = yield* endBefore(kept, on, split.earlier);

  yield* insertEvent({ ...kept.event, ...later, repeats: split.later, id, uid });

  yield* sql`
    update calendar_events set series_id = ${id}, uid = ${uid}, external_id = null, etag = null
    where series_id = ${kept.event.id} and original_start >= ${on}
  `;
  yield* sql`
    insert into event_access (event_id, thread_id, created_at)
    select ${id}, thread_id, created_at from event_access where event_id = ${kept.event.id}
  `;
  yield* sql`
    update automations set trigger = json_insert(trigger, '$.events[#]', ${id})
    where deleted_at is null and exists (
      select 1 from json_each(automations.trigger, '$.events') where value = ${kept.event.id}
    )
  `;

  return { kept: { event: { ...kept.event, ...later, id, uid }, changes }, series: later };
});

export const updateEvent = Effect.fn("calendar.change")(function* (
  threadId: string,
  id: string,
  { on, which, ...given }: Details & Chosen,
  asked: Asked = {},
) {
  const zone = yield* zoneFor(threadId, given.timeZone);
  const later = { id: randomUUID(), uid: randomUUID() };
  const chosen = { on, which };

  const edited = yield* editing(
    threadId,
    [id, later.id],
    asked,
    Effect.gen(function* () {
      const kept = yield* oneEvent(threadId, id);
      const series = seriesOf(kept.event);

      if (series === undefined) {
        const times = yield* retimed(kept.event, given, zone);
        const repeated =
          given.repeats === undefined || ruleFrom(given.repeats) === ""
            ? null
            : yield* repeatingFrom(times, given.repeats);

        yield* saveEvent(
          kept.event,
          threadId,
          { ...kept.event, ...given },
          { ...(repeated ?? times), repeats: repeated },
          given.calendar,
        );

        return { id, on: null, from: undefined };
      }
      const { on, which } = yield* pick(kept, series, chosen.on, chosen.which);

      if (which === "this") {
        yield* changeOne(kept, on, given, zone, "confirmed");

        return { id, on, from: undefined };
      }
      const from = which === "all" ? { kept, series } : yield* splitSeries(kept, series, on, later);
      const starts = yield* changeSeries(threadId, from.kept, from.series, on, given, zone);

      return { id: from.kept.event.id, on: null, from: starts };
    }),
  );

  yield* changed;

  return edited.on === null
    ? yield* nextTwo(threadId, edited.id, edited.from)
    : [occurrenceOn(yield* oneEvent(threadId, id), edited.on)];
});

export const deleteEvent = Effect.fn("calendar.delete")(function* (
  threadId: string,
  id: string,
  given: Chosen = {},
  asked: Asked = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* knownZone(threadId);
  const now = yield* Clock.currentTimeMillis;

  const deleted = yield* editing(
    threadId,
    [id],
    asked,
    Effect.gen(function* () {
      const kept = yield* oneEvent(threadId, id);
      const series = seriesOf(kept.event);
      const whole = { id, on: null, title: kept.event.title, which: undefined };
      const deleteAll = sql`
        update calendar_events set deleted_at = ${now}, changed_at = ${now} where id = ${id}
      `;

      if (series === undefined || (given.which === "all" && given.on === undefined)) {
        yield* deleteAll;

        return whole;
      }
      const { on, which } = yield* pick(kept, series, given.on, given.which);

      if (which === "this") {
        yield* changeOne(kept, on, {}, zone, "cancelled");

        return { ...whole, on, which };
      }
      const split = which === "following" ? splitAt(series, on) : undefined;

      if (split === undefined) {
        yield* deleteAll;

        return whole;
      }
      yield* endBefore(kept, on, split.earlier);
      yield* sql`delete from calendar_events where series_id = ${id} and original_start >= ${on}`;

      return { ...whole, on, which };
    }),
  );

  yield* changed;

  return deleted;
});

export const answerEvent = Effect.fn("calendar.answer")(function* (
  threadId: string,
  id: string,
  given: Chosen,
  response: Response,
) {
  const zone = yield* knownZone(threadId);
  const edited = yield* editing(
    threadId,
    [id],
    { response },
    Effect.gen(function* () {
      const kept = yield* oneEvent(threadId, id);
      const series = seriesOf(kept.event);

      if (kept.event.response === null) {
        return yield* new CantSchedule({
          why: `${kept.event.title} isn't an invitation, so there's nothing to answer.`,
        });
      }
      if (series === undefined || (given.which === "all" && given.on === undefined)) {
        return { id, on: null };
      }
      const { on, which } = yield* pick(kept, series, given.on, given.which);

      if (which === "this") {
        yield* changeOne(kept, on, {}, zone, "confirmed");
      }
      if (which === "following") {
        return yield* new CantSchedule({
          why: "An answer can be for this date or for all of them, not for the following ones.",
        });
      }

      return { id, on: which === "this" ? on : null };
    }),
  );

  yield* changed;

  return edited.on === null
    ? yield* nextTwo(threadId, id)
    : [occurrenceOn(yield* oneEvent(threadId, id), edited.on)];
});
