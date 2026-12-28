import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { NookFunction } from "./functions.ts";

const Files = Schema.Record(Schema.String, Schema.String);

const Version = Schema.Struct({
  seq: Schema.Int,
  files: Schema.fromJsonString(Files),
  program: Schema.String,
  functions: Schema.fromJsonString(Schema.Array(NookFunction)),
});

const NewVersion = Schema.Struct({
  files: Version.fields.files,
  program: Version.fields.program,
  functions: Version.fields.functions,
  threadId: Schema.NullOr(Schema.String),
});

export const liveVersion = Effect.fn("nooks.liveVersion")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Version,
    execute: () => sql`select seq, files, program, functions from versions where live = 1`,
  });

  return yield* find(undefined);
});

export const addVersion = Effect.fn("nooks.addVersion")(function* (
  version: typeof NewVersion.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const add = SqlSchema.findOne({
    Request: NewVersion,
    Result: Schema.Struct({ seq: Schema.Int }),
    execute: ({ files, program, functions, threadId }) => sql`
      insert into versions ${sql.insert({
        files,
        program,
        functions,
        thread_id: threadId,
        live: 1,
        created_at: now,
      })} returning seq
    `,
  });

  return yield* Effect.gen(function* () {
    yield* sql`update versions set live = null where live = 1`;
    const { seq } = yield* add(version);

    return seq;
  }).pipe(sql.withTransaction);
});

const mostFailures = 100;

export const recordFailure = Effect.fn("nooks.recordFailure")(function* (
  called: string,
  message: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into failures (version, function, message, created_at)
    select seq, ${called}, ${message}, ${now} from versions where live = 1
  `;
  yield* sql`
    delete from failures where seq <= (select max(seq) from failures) - ${mostFailures}
  `;
});
