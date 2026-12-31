import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

export const groupNames = Effect.fn("credentials.groupNames")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id, name: Schema.String }),
    execute: () => sql`
      select coalesce(workspace_id, thread_id) as id, coalesce(name, 'Group') as name
      from external_threads where audience = 'shared'
    `,
  });

  return new Map((yield* find(undefined)).map(({ id, name }): [string, string] => [id, name]));
});
