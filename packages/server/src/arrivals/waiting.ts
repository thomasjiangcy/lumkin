import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { type Arrival, columns } from "./arrivals.ts";

const staleAfter = Duration.toMillis("2 days");
const mostAtOnce = 40;

const Unseen = Schema.Struct({
  ...columns.fields,
  sortedAs: Schema.Literals(["soon", "later"]),
  createdAt: Schema.Int,
});

export const waitingArrivals = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - staleAfter;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Unseen,
    execute: () => sql`
      select id, source, account, external_id as externalId, sender, title, text,
        arrived_at as arrivedAt, sorted_as as sortedAs, created_at as createdAt
      from arrivals
      where sorted_as in ('soon', 'later') and run_id is null and created_at > ${since}
      order by sorted_as = 'soon' desc, arrived_at, rowid limit ${mostAtOnce}
    `,
  });

  return (yield* find(undefined)).toSorted((a, b) => a.arrivedAt - b.arrivedAt);
});

export const giveTo = Effect.fnUntraced(function* (
  runId: string,
  arrivals: ReadonlyArray<Pick<Arrival, "id">>,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update arrivals set run_id = ${runId} where ${sql.in(
    "id",
    arrivals.map(({ id }) => id),
  )}`;
});

export const giveBack = Effect.fnUntraced(function* (runId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update arrivals set run_id = null, sorted_as = 'later' where run_id = ${runId}`;
});
