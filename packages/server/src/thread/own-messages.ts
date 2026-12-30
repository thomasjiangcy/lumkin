import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { privateThread } from "#notifications/place.ts";
import { Wakeup } from "./wakeup.ts";

export const sayByItself = Effect.fn("thread.sayByItself")(function* (text: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into own_messages ${sql.insert({
    thread_id: yield* privateThread(),
    text,
    created_at: yield* Clock.currentTimeMillis,
  })}`;
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
});

export const waitingOwnMessages = Effect.fn("thread.waitingOwnMessages")(function* (
  threadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ seq: Schema.Int, text: Schema.String }),
    execute: (id) => sql`
      select seq, text from own_messages where thread_id = ${id} and event_id is null order by seq
    `,
  });

  return yield* find(threadId);
});

export const ownMessageSent = Effect.fn("thread.ownMessageSent")(function* (
  seq: number,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update own_messages set event_id = ${eventId} where seq = ${seq}`;
});
