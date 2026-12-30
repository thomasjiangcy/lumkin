import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { giveBack as giveBackArrivals } from "#arrivals/waiting.ts";

export const giveBack = Effect.fn("looks.giveBack")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [run] = yield* sql<{ readonly id: string }>`
    select id from automation_runs where thread_id = ${threadId}
      and not exists (select 1 from events where type = 'sent'
        and created_at >= automation_runs.created_at and data ->> 'runThreadId' = ${threadId})
      and not exists (select 1 from queue where kind = 'notice'
        and data ->> 'runThreadId' = ${threadId})
  `;

  if (run !== undefined) {
    yield* giveBackArrivals(run.id);
    yield* sql`delete from automation_runs where cause = ${`look:${run.id}`}`;
  }
});
