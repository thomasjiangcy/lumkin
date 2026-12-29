import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { placeOf } from "./calendars.ts";

export const eventsShownIn = Effect.fn("calendar.eventsShownIn")(function* (threadId: string) {
  if (!inGroup(yield* kindOf(threadId))) {
    return new Set<string>();
  }
  const sql = yield* SqlClient.SqlClient;
  const { id } = yield* placeOf(threadId);
  const rows = yield* sql<{ readonly id: string }>`
    select event_id as id from event_access where thread_id = ${id}
  `;

  return new Set(rows.map((row) => row.id));
});

export const accountsShownIn = Effect.fn("calendar.accountsShownIn")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const events = [...(yield* eventsShownIn(threadId))];
  const rows = yield* sql<{ readonly account: string }>`
    select distinct account from calendars where account is not null and id in (
      select calendar_id from calendar_events
      where id in (select value from json_each(${JSON.stringify(events)}))
    )
  `;

  return rows.map(({ account }) => account);
});

export const groupsShown = Effect.fn("calendar.groupsShown")(function* (
  events: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Schema.Struct({ id: Id, group: Schema.String }),
    execute: (ids) => sql`
      select event_id as id, coalesce(name, 'a group') as "group" from event_access
      join external_threads on external_threads.thread_id = event_access.thread_id
      where event_id in (select value from json_each(${JSON.stringify(ids)}))
      order by event_access.created_at
    `,
  });

  return Map.groupBy(yield* find(events), ({ id }) => id);
});

export const showEvent = Effect.fn("calendar.showEvent")(function* (
  eventId: string,
  groupThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into event_access ${sql.insert({
      event_id: eventId,
      thread_id: groupThreadId,
      created_at: yield* Clock.currentTimeMillis,
    })} on conflict do nothing
  `;
});

export const stopShowingEvent = Effect.fn("calendar.stopShowingEvent")(function* (
  eventId: string,
  groupThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const stopped = yield* sql`
    delete from event_access where event_id = ${eventId} and thread_id = ${groupThreadId}
    returning event_id
  `;

  return stopped.length > 0;
});
