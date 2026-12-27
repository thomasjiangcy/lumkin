import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { giveBack as giveBackArrivals } from "#arrivals/waiting.ts";

export const giveBack = Effect.fn("looks.giveBack")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [run] = yield* sql<{ readonly id: string }>`
    select id from automation_runs where thread_id = ${threadId}
      and not exists (select 1 from automation_messages where run_id = automation_runs.id)
  `;

  if (run !== undefined) {
    yield* giveBackArrivals(run.id);
    yield* sql`delete from automation_runs where cause = ${`look:${run.id}`}`;
  }
});
