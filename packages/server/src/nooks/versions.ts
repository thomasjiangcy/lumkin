import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { type Caller, NookFunction } from "./functions.ts";

const Files = Schema.Record(Schema.String, Schema.String);

const Version = Schema.Struct({
  seq: Schema.Int,
  files: Schema.fromJsonString(Files),
  program: Schema.String,
  functions: Schema.fromJsonString(Schema.Array(NookFunction)),
  page: Schema.String,
  threadId: Schema.NullOr(Schema.String),
});

export type Version = typeof Version.Type;

const NewVersion = Schema.Struct({
  files: Version.fields.files,
  program: Version.fields.program,
  functions: Version.fields.functions,
  page: Version.fields.page,
  summary: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  callId: Schema.optionalKey(Schema.String),
  memberId: Schema.String,
});

export const liveVersion = Effect.fn("nooks.liveVersion")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Version,
    execute: () => sql`
      select seq, files, program, functions, page, thread_id as threadId from versions
      where live = 1
    `,
  });

  return yield* find(undefined);
});

export const liveFunctions = Effect.fn("nooks.liveFunctions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ functions: Version.fields.functions }),
    execute: () => sql`select functions from versions where live = 1`,
  });

  return Option.match(yield* find(undefined), {
    onNone: () => [],
    onSome: ({ functions }) => functions,
  });
});

export const versionWith = Effect.fn("nooks.versionWith")(function* (seq: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Version,
    execute: (seq) => sql`
      select seq, files, program, functions, page, thread_id as threadId from versions
      where seq = ${seq}
    `,
  });

  return yield* find(seq);
});

export const wasPublishedBy = Effect.fn("nooks.wasPublishedBy")(function* (
  threadId: string,
  callId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from versions
    where thread_id = ${threadId} and call_id = ${callId} and finished = 1
  `;

  return found.length > 0;
});

const Published = Schema.Struct({
  seq: Schema.Int,
  summary: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  memberId: Schema.String,
  live: Schema.Literals([0, 1]),
  createdAt: Schema.Int,
});

export const versions = Effect.fn("nooks.versions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Published,
    execute: () => sql`
      select seq, summary, thread_id as threadId, member_id as memberId, live is not null as live,
        created_at as createdAt
      from versions where finished = 1 order by seq desc
    `,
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
    execute: ({
      files,
      program,
      functions,
      page,
      summary,
      threadId,
      callId = null,
      memberId,
    }) => sql`
      insert into versions ${sql.insert({
        files,
        program,
        functions,
        page,
        summary,
        thread_id: threadId,
        call_id: callId,
        member_id: memberId,
        created_at: now,
      })} returning seq
    `,
  });

  return (yield* add(version)).seq;
});

export const makeLive = Effect.fn("nooks.makeLive")(function* (
  seq: number,
  { restoring }: { readonly restoring: boolean } = { restoring: false },
) {
  const sql = yield* SqlClient.SqlClient;

  yield* Effect.gen(function* () {
    yield* sql`update versions set live = null where live = 1`;
    yield* sql`update versions set live = 1, finished = 1 where seq = ${seq}`;
    if (restoring) {
      yield* sql`insert into restoring (seq) values (1)`;
    }
  }).pipe(sql.withTransaction);
});

export const giveUpRestoring = Effect.fn("nooks.giveUpRestoring")(function* (seq: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(Effect.andThen(makeLive(seq), sql`delete from restoring`));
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

const mostWrites = 10_000;

export const recordWrite = Effect.fn("nooks.recordWrite")(function* (
  called: string,
  memberId: string,
  through: Caller["through"] | "schedule",
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into writes ${sql.insert({
    member_id: memberId,
    through,
    function: called,
    created_at: yield* Clock.currentTimeMillis,
  })}`;
  yield* sql`delete from writes where seq <= (select max(seq) from writes) - ${mostWrites}`;
});
