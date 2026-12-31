import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { NookResult, ScriptFailed, turnFinished } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { escaped } from "#external/markdown.ts";
import { nookWords } from "#nooks/words.ts";
import { ownersWords } from "#words.ts";
import type { Claim } from "./claims.ts";
import { appendInTransaction } from "./events.ts";
import { isReply } from "./states.ts";

const Untold = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("nook-result"),
    data: Schema.fromJsonString(NookResult),
  }),
  Schema.Struct({
    type: Schema.Literal("script-failed"),
    data: Schema.fromJsonString(ScriptFailed),
  }),
]);

export const sendUntold = Effect.fn("thread.sendUntold")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Untold,
    execute: (id) => sql`
      select type, data from events
      where thread_id = ${id} and type in ('nook-result', 'script-failed')
        and seq > coalesce((select max(seq) from events where thread_id = ${id}
          and (type = ${turnFinished} or ${sql.literal(isReply)})), 0)
      order by seq
    `,
  });
  const now = yield* Clock.currentTimeMillis;

  for (const { type, data } of yield* find(claim.threadId)) {
    const words = yield* ownersWords;
    const text =
      type === "nook-result"
        ? nookWords(words, data, now)
        : escaped(words.failuresRun({ name: data.name }));

    yield* appendInTransaction(claim, {
      type: "sent",
      data: { content: [{ type: "text", text }] },
    });
  }
});
