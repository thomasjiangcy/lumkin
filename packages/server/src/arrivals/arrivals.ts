import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

export type Source = "email" | "calendar";

export const Sorted = Schema.Literals(["noise", "soon", "later"]);
export type Sorted = typeof Sorted.Type;

export const columns = Schema.Struct({
  id: Id,
  source: Schema.Literals(["email", "calendar"]),
  account: Schema.String,
  externalId: Schema.String,
  sender: Schema.String,
  title: Schema.String,
  text: Schema.String,
  arrivedAt: Schema.Int,
});
export type Arrival = typeof columns.Type;

const kept = Duration.toMillis("30 days");
const unsortedFor = Duration.toMillis("6 hours");

export const addArrival = Effect.fnUntraced(function* (arrival: Omit<Arrival, "id">) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into arrivals ${sql.insert({
    id: randomUUID(),
    source: arrival.source,
    account: arrival.account,
    external_id: arrival.externalId,
    sender: arrival.sender,
    title: arrival.title,
    text: arrival.text,
    arrived_at: arrival.arrivedAt,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict do nothing`;
});

export const unsortedArrivals = Effect.fnUntraced(function* (limit: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: columns,
    execute: () => sql`
      select id, source, account, external_id as externalId, sender, title, text,
        arrived_at as arrivedAt
      from arrivals where sorted_as is null order by arrived_at, rowid limit ${limit}
    `,
  });

  return yield* find(undefined);
});

export const setSorted = Effect.fnUntraced(function* (id: string, sorted: Sorted) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update arrivals set sorted_as = ${sorted} where id = ${id}`;
});

export const giveUpSorting = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update arrivals set sorted_as = 'later'
    where sorted_as is null and created_at < ${(yield* Clock.currentTimeMillis) - unsortedFor}
  `;
});

export const forgetOldArrivals = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from arrivals where created_at < ${(yield* Clock.currentTimeMillis) - kept}`;
});

export const forgetEverything = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from email_checks`;
  yield* sql`delete from arrivals`;
});

export const forgetArrivals = Effect.fnUntraced(function* (source: Source, account: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from arrivals where source = ${source} and account = ${account}`;
});
