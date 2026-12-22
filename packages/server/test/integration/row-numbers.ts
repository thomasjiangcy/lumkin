import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { nothing } from "./new-database.ts";

export const rowId = Effect.fnUntraced(function* (
  table: "automations" | "calendar_events" | "calendars",
  row: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly id: string }>`
    select id from ${sql(table)} where rowid = ${row}
  `;

  return found?.id ?? nothing;
});

export const withRowNumbers = Effect.fnUntraced(function* (text: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly id: string; readonly row: number }>`
    select id, rowid as row from automations
    union all select id, rowid from calendar_events
    union all select id, rowid from calendars
  `;

  return rows.reduce((so, { id, row }) => so.replaceAll(id, String(row)), text);
});
