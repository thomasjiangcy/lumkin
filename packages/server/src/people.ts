import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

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

export const isOwner = Effect.fn("people.isOwner")(function* (
  provider: string,
  externalId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from identities join people on people.id = identities.person_id
    where people.owner = 1 and identities.provider = ${provider}
      and identities.external_id = ${externalId}
  `;

  return found.length > 0;
});
