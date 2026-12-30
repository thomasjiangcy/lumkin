import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";

const enough = 3;

export const failedInARow = Effect.fn("automations.failedInARow")(function* (automationId: string) {
  const sql = yield* SqlClient.SqlClient;
  const latest = yield* sql<{ readonly reason: string | null }>`
    select (
      select data ->> '$.reason' from events
      where events.thread_id = automation_runs.thread_id and events.type = ${turnFinished}
      order by events.seq desc limit 1
    ) as reason
    from automation_runs where automation_id = ${automationId}
    order by due_at desc, rowid desc limit ${enough}
  `;
  const worked = latest.findIndex(({ reason }) => reason !== "failed");

  return worked === -1 ? latest.length : worked;
});
