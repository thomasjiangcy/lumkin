import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

/** The id of the person Lumkin belongs to, who always exists. */
export const ownerId = Effect.fn("people.owner")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`select id from people where owner = 1`,
  });

  const { id } = yield* find(undefined);

  return id;
});
