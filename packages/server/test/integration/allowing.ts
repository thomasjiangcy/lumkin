import { randomUUID } from "node:crypto";

import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { allowShare } from "#sharing/allow.ts";
import { openAsk } from "#thread/asks.ts";
import { AskOwner } from "#tools/tool.ts";
import { main } from "./new-database.ts";

const answerTo = Effect.fnUntraced(function* (toolCallId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.String,
    Result: Schema.Struct({ result: Schema.String }),
    execute: (id) => sql`
      select data ->> '$.answered.result' as result from queue
      where kind = 'card-answer' and data ->> '$.answered.toolCallId' = ${id}
    `,
  });

  return (yield* find(toolCallId)).result;
});

export const allowing = <A, E, R>(asks: Effect.Effect<A, E | AskOwner, R>) =>
  Effect.gen(function* () {
    const toolCallId = randomUUID();
    const refused = yield* Effect.flip(asks);

    if (!(refused instanceof AskOwner)) {
      return yield* Effect.die(refused);
    }
    yield* openAsk(main, toolCallId, refused.asking);
    yield* allowShare(main, toolCallId);

    return yield* answerTo(toolCallId);
  });
