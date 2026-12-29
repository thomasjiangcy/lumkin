import { randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { forgetArrivals } from "#arrivals/arrivals.ts";
import { repeatsOf } from "./recurrence.ts";
import { datesOf, timesOn } from "./series.ts";
import type { Account, Changed, DateOf, ListedCalendar, ServiceEvent } from "./services.ts";
import { isDay, localTo, shown, type Times } from "./times.ts";

const Copied = Schema.Struct({
  id: Id,
  service: Schema.String,
  account: Schema.String,
  externalId: Schema.String,
  name: Schema.String,
  bookmark: Schema.NullOr(Schema.String),
  syncedAt: Schema.NullOr(Schema.Int),
});
export type Copied = typeof Copied.Type;

export const copiedCalendars = Effect.fn("calendar.copiedCalendars")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Copied,
    execute: () => sql`
      select id, provider as service, account, external_id as externalId, name,
        sync_token as bookmark, synced_at as syncedAt
      from calendars where provider is not null order by rowid
    `,
  });

  return yield* find(undefined);
});

export const copiedFrom = Effect.fn("calendar.copiedFrom")(function* (from: Account) {
  return (yield* copiedCalendars()).filter(
    ({ service, account }) => service === from.service && account === from.account,
  );
});

const Series = Schema.Struct({
  id: Id,
  starts: Schema.String,
  ends: Schema.String,
  timeZone: Schema.NullOr(Schema.String),
  recurrence: Schema.fromJsonString(Schema.Array(Schema.String)),
});

const called = Effect.fnUntraced(function* (calendarId: string, externalId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Series,
    execute: () => sql`
      select id, starts, ends, time_zone as timeZone, recurrence from calendar_events
      where calendar_id = ${calendarId} and external_id = ${externalId}
        and series_id is null and deleted_at is null
    `,
  });

  return yield* find(undefined);
});

const readable = (event: ServiceEvent) => {
  try {
    const repeats = repeatsOf(event.recurrence, event);

    return (
      repeats === undefined ||
      datesOf({ ...event, ...repeats })
        .take(1)
        .toArray().length > 0
    );
  } catch {
    return false;
  }
};

const valuesOf = (event: ServiceEvent) => ({
  uid: event.uid,
  external_id: event.externalId,
  etag: event.etag,
  title: event.title,
  starts: event.starts,
  ends: event.ends,
  time_zone: event.timeZone,
  recurrence: JSON.stringify(event.recurrence),
  status: event.status,
  busy: event.busy ? 1 : 0,
  visibility: event.visibility,
  owner_response: event.response,
  place: event.place,
  notes: event.notes,
  guests: JSON.stringify(event.guests),
  video_link: event.videoLink,
  creator: event.creator,
});

const whatMatters =
  "title, starts, ends, time_zone, recurrence, status, busy, place, notes, deleted_at";

const keepEvent = Effect.fnUntraced(function* (calendarId: string, given: ServiceEvent) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const event = readable(given) ? given : { ...given, recurrence: [] };

  if (event !== given) {
    yield* Effect.logWarning("Couldn't read how an event repeats, so only its first date is kept");
  }
  const before = yield* called(calendarId, event.externalId);

  if (
    Option.exists(
      before,
      ({ starts, timeZone, recurrence }) =>
        starts !== event.starts ||
        timeZone !== event.timeZone ||
        recurrence.join("\n") !== event.recurrence.join("\n"),
    )
  ) {
    yield* sql`delete from calendar_events where series_id = ${Option.getOrThrow(before).id}`;
  }
  yield* sql`
    insert into calendar_events ${sql.insert({
      id: randomUUID(),
      calendar_id: calendarId,
      ...valuesOf(event),
      created_at: now,
      changed_at: now,
    })} on conflict (calendar_id, external_id) do update set
      changed_at = case when
        (${sql.literal(whatMatters)})
        is not (excluded.title, excluded.starts, excluded.ends, excluded.time_zone,
          excluded.recurrence, excluded.status, excluded.busy, excluded.place, excluded.notes, null)
        then excluded.changed_at else changed_at end,
      uid = excluded.uid, etag = excluded.etag, title = excluded.title, starts = excluded.starts,
      ends = excluded.ends, time_zone = excluded.time_zone, recurrence = excluded.recurrence,
      status = excluded.status, busy = excluded.busy, visibility = excluded.visibility,
      owner_response = excluded.owner_response, place = excluded.place, notes = excluded.notes,
      guests = excluded.guests, video_link = excluded.video_link, creator = excluded.creator,
      series_id = null, original_start = null, deleted_at = null
  `;
});

const loseEvent = Effect.fnUntraced(function* (calendarId: string, externalId: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
    update calendar_events set deleted_at = ${now}, changed_at = ${now}
    where calendar_id = ${calendarId} and external_id = ${externalId}
      and series_id is null and deleted_at is null
  `;
  yield* sql`
    delete from calendar_events
    where calendar_id = ${calendarId} and external_id = ${externalId} and series_id is not null
  `;
});

const usualStart = ({ originalStart }: DateOf, series: Times) =>
  typeof originalStart === "string"
    ? isDay(series.starts)
      ? originalStart
      : `${originalStart}${series.starts.slice(10)}`
    : isDay(series.starts)
      ? shown(localTo(originalStart, "UTC")).slice(0, 10)
      : shown(localTo(originalStart, series.timeZone ?? "UTC"));

const Before = Schema.Struct({
  id: Id,
  createdAt: Schema.Int,
  changedAt: Schema.Int,
  matters: Schema.String,
});

const keepDate = Effect.fnUntraced(function* (calendarId: string, change: Changed, of: DateOf) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* called(calendarId, of.series);

  if (Option.isNone(found)) {
    return yield* change.kind === "gone"
      ? loseEvent(calendarId, change.externalId)
      : keepEvent(calendarId, change);
  }
  const series = found.value;
  const original = usualStart(of, series);
  const same = sql`calendar_id = ${calendarId} and (external_id = ${change.externalId}
    or (series_id = ${series.id} and original_start = ${original}))`;

  const { starts, ends, timeZone } = timesOn(series, original);
  const findBefore = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Before,
    execute: () => sql`
      select id, created_at as createdAt, changed_at as changedAt,
        json_array(${sql.literal(whatMatters)}) as matters
      from calendar_events where ${same}
      union all
      select ${randomUUID()}, ${now}, changed_at,
        json_array(title, ${starts}, ${ends}, ${timeZone}, '[]', status, busy, place, notes, null)
      from calendar_events where id = ${series.id}
      limit 1
    `,
  });
  const before = yield* findBefore(undefined);

  yield* sql`delete from calendar_events where ${same}`;

  if (change.kind === "kept") {
    yield* sql`insert into calendar_events ${sql.insert({
      id: before.id,
      calendar_id: calendarId,
      series_id: series.id,
      original_start: original,
      ...valuesOf(change),
      created_at: before.createdAt,
      changed_at: now,
    })}`;
  } else {
    yield* sql`
      insert into calendar_events (id, calendar_id, uid, external_id, series_id, original_start,
        title, starts, ends, time_zone, status, created_at, changed_at)
      select ${before.id}, calendar_id, uid, ${change.externalId}, id, ${original},
        title, ${starts}, ${ends}, ${timeZone}, 'cancelled', ${before.createdAt}, ${now}
      from calendar_events where id = ${series.id}
    `;
  }
  yield* sql`
    update calendar_events set changed_at = ${before.changedAt}
    where id = ${before.id} and json_array(${sql.literal(whatMatters)}) = ${before.matters}
  `;
});

const loseAllBut = Effect.fnUntraced(function* (
  calendarId: string,
  changed: ReadonlyArray<Changed>,
) {
  const sql = yield* SqlClient.SqlClient;
  const known = new Set(changed.map(({ externalId }) => externalId));
  const kept = yield* sql<{ readonly externalId: string }>`
    select external_id as externalId from calendar_events
    where calendar_id = ${calendarId} and deleted_at is null and external_id is not null
  `;

  yield* sql`
    delete from calendar_events
    where calendar_id = ${calendarId} and series_id is not null and external_id is null
  `;
  yield* Effect.forEach(
    kept.filter(({ externalId }) => !known.has(externalId)),
    ({ externalId }) => loseEvent(calendarId, externalId),
    { discard: true },
  );
});

export const keepChanges = Effect.fn("calendar.keepChanges")(function* (
  calendarId: string,
  changed: ReadonlyArray<Changed>,
  everything = false,
) {
  if (everything) {
    yield* loseAllBut(calendarId, changed);
  }
  for (const change of changed) {
    if (change.dateOf === null) {
      yield* change.kind === "gone"
        ? loseEvent(calendarId, change.externalId)
        : keepEvent(calendarId, change);
    }
  }
  for (const change of changed) {
    if (change.dateOf !== null) {
      yield* keepDate(calendarId, change, change.dateOf);
    }
  }
});

export const putNewEventsOn = Effect.fnUntraced(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update calendars set main = null where main = 1`;
  yield* sql`update calendars set main = 1 where id = ${id}`;
});

const Found = Schema.Struct({ id: Id });

const removeCalendars = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const these = sql.in("calendar_id", ids);

  yield* sql`delete from calendar_webhooks where ${these}`;
  yield* sql`delete from calendar_access where ${these}`;
  yield* sql`
    delete from event_access where event_id in (select id from calendar_events where ${these})
  `;
  yield* sql`delete from calendar_events where series_id is not null and ${these}`;
  yield* sql`delete from calendar_events where ${these}`;
  yield* sql`delete from calendars where ${sql.in("id", ids)}`;
  yield* sql`
    update automations set deleted_at = ${now}, changed_at = ${now}
    where deleted_at is null
      and json_type(automations.trigger, '$.events') = 'array'
      and not exists (select 1 from json_each(automations.trigger, '$.events') as wanted
        join calendar_events on calendar_events.id = wanted.value)
  `;
  const next = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Found,
    execute: () => sql`
      select id from calendars
      where can_edit = 1 and not exists (select 1 from calendars where main = 1)
      order by provider is null, rowid limit 1
    `,
  });

  yield* Effect.flatMap(
    next(undefined),
    Option.match({ onNone: () => Effect.void, onSome: ({ id }) => putNewEventsOn(id) }),
  );
});

export const keepCalendars = Effect.fn("calendar.keepCalendars")(function* (
  from: Account,
  listed: ReadonlyArray<ListedCalendar>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const all = yield* copiedCalendars();
  const before = yield* copiedFrom(from);
  const gone = before.filter((copy) =>
    listed.every(({ externalId }) => externalId !== copy.externalId),
  );

  for (const { externalId, name, canEdit } of listed) {
    yield* sql`
      insert into calendars ${sql.insert({
        id: randomUUID(),
        name,
        provider: from.service,
        account: from.account,
        external_id: externalId,
        can_edit: canEdit ? 1 : 0,
        created_at: now,
      })} on conflict (provider, account, external_id)
        do update set name = excluded.name, can_edit = excluded.can_edit
    `;
  }
  if (gone.length > 0) {
    yield* removeCalendars(gone.map(({ id }) => id));
  }
  const after = yield* copiedFrom(from);
  const main = after.find((copy) =>
    listed.some(({ externalId, canEdit }) => canEdit && externalId === copy.externalId),
  );

  if (all.length === 0 && main !== undefined) {
    yield* putNewEventsOn(main.id);
  }

  return after;
});

export const forgetCalendars = Effect.fn("calendar.forgetCalendars")(function* (from: Account) {
  const ids = (yield* copiedFrom(from)).map(({ id }) => id);

  yield* forgetArrivals("calendar", from.account);

  if (ids.length > 0) {
    yield* removeCalendars(ids);
  }
});
