import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { calendarsIn } from "./calendars.ts";
import { eventsShownIn } from "./event-access.ts";
import { repeatsOf } from "./recurrence.ts";
import { type Series, timesOn } from "./series.ts";
import { Guest, Response, Visibility } from "./services.ts";
import type { Times } from "./times.ts";

const Row = Schema.Struct({
  id: Id,
  calendarId: Id,
  uid: Schema.String,
  seriesId: Schema.NullOr(Id),
  originalStart: Schema.NullOr(Schema.String),
  title: Schema.String,
  starts: Schema.String,
  ends: Schema.String,
  timeZone: Schema.NullOr(Schema.String),
  recurrence: Schema.fromJsonString(Schema.Array(Schema.String)),
  status: Schema.Literals(["confirmed", "tentative", "cancelled"]),
  place: Schema.String,
  notes: Schema.String,
  addedBy: Schema.NullOr(Id),
  addedByName: Schema.NullOr(Schema.String),
  externalId: Schema.NullOr(Schema.String),
  etag: Schema.NullOr(Schema.String),
  guests: Schema.fromJsonString(Schema.Array(Guest)),
  videoLink: Schema.String,
  response: Schema.NullOr(Response),
  deletedAt: Schema.NullOr(Schema.Int),
  busy: Schema.BooleanFromBit,
  visibility: Visibility,
  changedAt: Schema.Int,
});
export type Row = typeof Row.Type;

const columns = (sql: SqlClient.SqlClient) => sql`
  id, calendar_id as calendarId, uid, series_id as seriesId,
  original_start as originalStart, title, starts, ends, time_zone as timeZone,
  recurrence, status, place, notes, busy, visibility, added_by as addedBy,
  changed_at as changedAt,
  (select coalesce((select name from identities where person_id = people.id
        order by identities.created_at desc, identities.id limit 1), '')
      from people where people.id = added_by and people.owner is null) as addedByName,
  external_id as externalId, etag, guests, video_link as videoLink,
  owner_response as response, deleted_at as deletedAt
`;

export const rowsAbout = Effect.fn("calendar.rowsAbout")(function* (ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Row,
    execute: (ids) => sql`
      select ${columns(sql)} from calendar_events
      where ${sql.in("id", ids)} or ${sql.in("series_id", ids)}
    `,
  });

  return yield* find(ids);
});

export type Occurrence = Times & {
  readonly id: string;
  readonly calendarId: string;
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly addedByName: string | null;
  readonly guests: ReadonlyArray<Guest>;
  readonly videoLink: string;
  readonly response: Response | null;
  readonly uid: string;
  readonly busy: boolean;
  readonly visibility: Visibility;
  readonly changedAt: number;
  readonly on: string | null;
  readonly rule: string | null;
  readonly changed: boolean;
  readonly hidden: boolean;
};

export type Kept = { readonly event: Row; readonly changes: ReadonlyMap<string, Row> };

export const seriesOf = ({ starts, ends, timeZone, recurrence }: Row): Series | undefined => {
  const times = { starts, ends, timeZone };
  const repeats = repeatsOf(recurrence, times);

  return repeats === undefined ? undefined : { ...times, ...repeats };
};

export const single = (row: Row): Occurrence => ({
  ...row,
  on: null,
  rule: null,
  changed: false,
  hidden: false,
});

export const occurrenceOn = ({ event, changes }: Kept, on: string): Occurrence => {
  const change = changes.get(on);
  const rule = seriesOf(event)?.rule ?? null;

  return change === undefined
    ? { ...event, ...timesOn(event, on), on, rule, changed: false, hidden: false }
    : {
        ...change,
        id: event.id,
        addedByName: event.addedByName,
        on,
        rule,
        changed: true,
        hidden: false,
      };
};

export const keptIn = Effect.fnUntraced(function* (threadId: string, which: Statement.Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const calendars = yield* calendarsIn(threadId);
  const shown = yield* eventsShownIn(threadId);
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Row,
    execute: (ids) => sql`
      with found as (
        select * from calendar_events
        where (${sql.in("calendar_id", ids)}
            or id in (select value from json_each(${JSON.stringify([...shown])})))
          and series_id is null and deleted_at is null
          and ${which}
      ),
      wanted as (
        select * from found
        union all
        select changes.* from calendar_events changes join found on found.id = changes.series_id
      )
      select ${columns(sql)} from wanted
    `,
  });
  const rows =
    calendars.length === 0 && shown.size === 0 ? [] : yield* find(calendars.map(({ id }) => id));
  const changes = Map.groupBy(rows, ({ seriesId }) => seriesId);

  return {
    calendars,
    shown,
    kept: (changes.get(null) ?? []).map((event): Kept => ({
      event,
      changes: new Map(
        (changes.get(event.id) ?? []).flatMap((change) =>
          change.originalStart === null ? [] : [[change.originalStart, change]],
        ),
      ),
    })),
  };
});
