import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { accountOwner } from "#control/linked.ts";

const Account = Schema.Struct({ provider: Schema.String, externalId: Schema.String });

export const accountsOfPerson = Effect.fn("member.accountsOfPerson")(function* (personId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Account,
    execute: (id) => sql`
      select provider, external_id as externalId from identities where person_id = ${id}
      order by created_at, id
    `,
  });

  return yield* find(personId);
});

export const memberOfPerson = Effect.fn("member.memberOfPerson")(function* (personId: string) {
  for (const { provider, externalId } of yield* accountsOfPerson(personId)) {
    const memberId = yield* accountOwner(provider, externalId);

    if (Option.isSome(memberId)) {
      return memberId.value;
    }
  }
  return undefined;
});
