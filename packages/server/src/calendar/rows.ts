import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema, type Statement } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { calendarsIn } from "./calendars.ts";
import { type Series, timesOn } from "./series.ts";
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
  guest: Schema.NullOr(Schema.String),
  busy: Schema.BooleanFromBit,
  private: Schema.BooleanFromBit,
  changedAt: Schema.Int,
});
export type Row = typeof Row.Type;

export type Occurrence = Times & {
  readonly id: string;
  readonly calendarId: string;
  readonly title: string;
  readonly place: string;
  readonly notes: string;
  readonly guest: string | null;
  readonly busy: boolean;
  readonly private: boolean;
  readonly changedAt: number;
  readonly on: string | null;
  readonly rule: string | null;
  readonly changed: boolean;
  readonly hidden: boolean;
};

export type Kept = { readonly event: Row; readonly changes: ReadonlyMap<string, Row> };

const prefix = "RRULE:";

export const recurrenceOf = (rule: string | null) =>
  JSON.stringify(rule === null ? [] : [`${prefix}${rule}`]);

export const ruleOf = ({ recurrence }: Row) =>
  recurrence.find((line) => line.startsWith(prefix))?.slice(prefix.length) ?? null;

export const seriesOf = (row: Row): Series | undefined => {
  const rule = ruleOf(row);

  return rule === null
    ? undefined
    : { starts: row.starts, ends: row.ends, timeZone: row.timeZone, rule };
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
  const rule = ruleOf(event);

  return change === undefined
    ? { ...event, ...timesOn(event, on), on, rule, changed: false, hidden: false }
    : { ...change, id: event.id, guest: event.guest, on, rule, changed: true, hidden: false };
};

export const keptIn = Effect.fnUntraced(function* (threadId: string, which: Statement.Fragment) {
  const sql = yield* SqlClient.SqlClient;
  const calendars = yield* calendarsIn(threadId);
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Row,
    execute: (ids) => sql`
      with found as (
        select * from calendar_events
        where ${sql.in("calendar_id", ids)} and series_id is null and deleted_at is null
          and ${which}
      ),
      wanted as (
        select * from found
        union all
        select changes.* from calendar_events changes join found on found.id = changes.series_id
      )
      select id, calendar_id as calendarId, uid, series_id as seriesId,
        original_start as originalStart, title, starts, ends, time_zone as timeZone,
        recurrence, status, place, notes, busy, private, added_by as addedBy,
        changed_at as changedAt,
        (select coalesce((select name from identities where person_id = people.id
            order by identities.created_at desc, identities.id limit 1), '')
          from people where people.id = added_by and people.owner is null) as guest
      from wanted
    `,
  });
  const rows = calendars.length === 0 ? [] : yield* find(calendars.map(({ id }) => id));
  const changes = Map.groupBy(rows, ({ seriesId }) => seriesId);

  return {
    calendars,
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
