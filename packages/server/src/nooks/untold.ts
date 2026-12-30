import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { NookResult, turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import type { Claim } from "#thread/claims.ts";
import { appendInTransaction } from "#thread/events.ts";
import { isReply } from "#thread/states.ts";
import { ownersWords } from "#words.ts";
import { nookWords } from "./words.ts";

export const sendUntoldResults = Effect.fn("nooks.sendUntoldResults")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ data: Schema.fromJsonString(NookResult) }),
    execute: (id) => sql`
      select data from events where thread_id = ${id} and type = 'nook-result'
        and seq > coalesce((select max(seq) from events where thread_id = ${id}
          and (type = ${turnFinished} or ${sql.literal(isReply)})), 0)
      order by seq
    `,
  });
  const now = yield* Clock.currentTimeMillis;

  for (const { data } of yield* find(claim.threadId)) {
    yield* appendInTransaction(claim, {
      type: "sent",
      data: { content: [{ type: "text", text: nookWords(yield* ownersWords, data, now) }] },
    });
  }
});
