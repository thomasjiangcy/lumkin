import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { updateSetting } from "#settings.ts";
import { zoneWhere } from "./home.ts";

export const said = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ readonly text: string }>`
    select data ->> '$.content[0].text' as text from queue where kind = 'notice' order by seq
  `;

  yield* sql`delete from queue where kind = 'notice'`;

  return found.map(({ text }) => text.replaceAll(/\d\d:\d\d/g, "14:35"));
});

export const inTheZoneWhere = (hour: number) =>
  Effect.flatMap(zoneWhere(hour), (zone) => updateSetting("locale.time_zone", zone));
