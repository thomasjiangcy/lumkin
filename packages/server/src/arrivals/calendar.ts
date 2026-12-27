import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { addArrival } from "./arrivals.ts";

export const addChangesByOthers = Effect.fnUntraced(function* (
  calendarId: string,
  account: string,
  since: number,
  today: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const changed = yield* sql<{
    readonly id: string;
    readonly creator: string;
    readonly title: string;
    readonly starts: string;
    readonly ends: string;
    readonly timeZone: string | null;
    readonly place: string;
    readonly repeats: number;
    readonly gone: number;
    readonly added: number;
    readonly changedAt: number;
  }>`
    select calendar_events.id, coalesce(calendar_events.creator, series.creator) as creator,
      calendar_events.title, calendar_events.starts, calendar_events.ends,
      calendar_events.time_zone as timeZone, calendar_events.place,
      calendar_events.recurrence <> '[]' as repeats,
      calendar_events.deleted_at is not null or calendar_events.status = 'cancelled' as gone,
      calendar_events.created_at >= ${since} and calendar_events.series_id is null as added,
      calendar_events.changed_at as changedAt
    from calendar_events join calendars on calendars.id = calendar_events.calendar_id
    left join calendar_events as series on series.id = calendar_events.series_id
    where calendar_events.calendar_id = ${calendarId} and calendar_events.changed_at >= ${since}
      and (can_edit = 1 or calendar_events.owner_response is not null)
      and calendar_events.owner_response is not 'declined'
      and lower(coalesce(calendar_events.creator, series.creator)) <> ${account.toLowerCase()}
      and (calendar_events.ends >= ${today} or calendar_events.recurrence <> '[]')
    order by calendar_events.rowid
  `;

  for (const event of changed) {
    const what =
      event.gone === 1 ? "Removed or cancelled" : event.added === 1 ? "New event" : "Changed event";
    const when = `${event.starts} to ${event.ends}${event.timeZone === null ? "" : ` ${event.timeZone}`}`;

    yield* addArrival({
      source: "calendar",
      account,
      externalId: event.id,
      sender: event.creator,
      title: event.title,
      text: [
        `${what}, ${when}`,
        ...(event.repeats === 1 ? ["repeats"] : []),
        ...(event.place === "" ? [] : [`at ${event.place}`]),
      ].join(", "),
      arrivedAt: event.changedAt,
    });
  }
});
