import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { type Arrival, columns } from "./arrivals.ts";

const checksAt = [8, 13, 18];
const dayStarts = 7;
const dayEnds = 23;
const grouped = Duration.toMillis("10 minutes");
const staleAfter = Duration.toMillis("2 days");
const mostAtOnce = 40;

interface Waiting {
  readonly sortedAs: "soon" | "later";
  readonly createdAt: number;
}

const firstAt = (hours: ReadonlyArray<number>, after: number, zone: string) => {
  const today = Temporal.Instant.fromEpochMilliseconds(after)
    .toZonedDateTimeISO(zone)
    .toPlainDate();

  return Math.min(
    ...[today, today.add({ days: 1 })]
      .flatMap((day) =>
        hours.map(
          (hour) => day.toZonedDateTime({ timeZone: zone, plainTime: { hour } }).epochMilliseconds,
        ),
      )
      .filter((time) => time > after),
  );
};

const inTheDay = (time: number, zone: string) => {
  const { hour } = Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone);

  return hour >= dayStarts && hour < dayEnds ? time : firstAt([dayStarts], time, zone);
};

export const lookAt = (waiting: ReadonlyArray<Waiting>, lastLook: number, zone: string) =>
  waiting.length === 0
    ? undefined
    : Math.min(
        ...waiting.map(({ sortedAs, createdAt }) =>
          sortedAs === "soon"
            ? Math.max(inTheDay(createdAt + grouped, zone), lastLook + 1)
            : firstAt(checksAt, Math.max(createdAt, lastLook), zone),
        ),
      );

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

export const lookAgainLater = Effect.fn("arrivals.lookAgainLater")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update arrivals set run_id = null, sorted_as = 'later'
    where run_id = (select id from automation_runs where thread_id = ${threadId})
      and not exists (select 1 from automation_messages
        where automation_messages.run_id = arrivals.run_id)
  `;
});
