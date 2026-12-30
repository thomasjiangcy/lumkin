import { randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ModelFailure } from "@lumkin/api/events.ts";
import { ModelProvider } from "@lumkin/api/providers.ts";
import { ReasoningEffort } from "@lumkin/api/api.ts";
import { Content } from "@lumkin/api/content.ts";
import { ownerId } from "#people.ts";
import { recordSent } from "#thread/idempotency-keys.ts";
import { addInput } from "#thread/queue.ts";
import { isReply } from "#thread/states.ts";
import { startThread } from "#thread/threads.ts";
import { Offer } from "./look.ts";
import { namesOfNooks } from "./nooks.ts";

export const Choice = Schema.Struct({
  provider: ModelProvider,
  name: Schema.String,
  effort: Schema.optionalKey(ReasoningEffort),
});
export type Choice = typeof Choice.Type;

const NewBuild = Schema.Struct({
  nookId: Id,
  name: Schema.String,
  fromThreadId: Id,
  model: Schema.fromJsonString(Choice),
  otherModel: Schema.NullOr(Schema.fromJsonString(Choice)),
  baseVersion: Schema.NullOr(Schema.Int),
  offer: Schema.NullOr(Schema.fromJsonString(Offer)),
  designs: Schema.BooleanFromBit,
  lookedAt: Schema.NullOr(Schema.String),
});
export type NewBuild = typeof NewBuild.Type;

const Build = Schema.Struct({
  ...NewBuild.fields,
  threadId: Id,
  failedTries: Schema.Int,
  state: Schema.Literals(["building", "asking", "published", "moved", "failed"]),
  told: Schema.BooleanFromBit,
  askedFrom: Schema.Int,
  createdAt: Schema.Int,
});
export type Build = typeof Build.Type;

const columns = `nook_id as nookId, name, thread_id as threadId, from_thread_id as fromThreadId,
  model, other_model as otherModel, base_version as baseVersion, offer, designs,
  looked_at as lookedAt, failed_tries as failedTries, state, told,
  asked_from as askedFrom, created_at as createdAt`;

export const buildIn = Effect.fn("nooks.buildIn")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Build,
    execute: (id) => sql`select ${sql.literal(columns)} from nook_builds where thread_id = ${id}`,
  });

  return yield* find(threadId);
});

export const buildsOf = Effect.fn("nooks.buildsOf")(function* (nookId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Build,
    execute: (id) =>
      sql`select ${sql.literal(columns)} from nook_builds where nook_id = ${id} order by seq`,
  });

  return yield* find(nookId);
});

export const isUnfinished = ({ state }: Pick<Build, "state">) =>
  state === "building" || state === "asking";

export type Given = {
  readonly content: typeof Content.Type;
  readonly background: string;
  readonly key?: string | undefined;
};

const give = Effect.fnUntraced(function* (threadId: string, { content, background, key }: Given) {
  const data = { authorId: yield* ownerId(), content, background };
  const { id, createdAt } = yield* addInput({ threadId, data });

  if (key !== undefined) {
    yield* recordSent(key, { threadId, id, createdAt });
  }
});

export const giveMore = Effect.fn("nooks.giveMore")(function* (
  threadId: string,
  fromThreadId: string,
  given: Given,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.andThen(
      sql`
        update nook_builds set from_thread_id = ${fromThreadId} where thread_id = ${threadId}
      `,
      give(threadId, given),
    ),
  );
});

const inTransaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect));

export const addBuild = Effect.fn("nooks.addBuild")(function* (build: NewBuild, given: Given) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const threadId = yield* startThread();
  const add = SqlSchema.void({
    Request: NewBuild,
    execute: ({
      nookId,
      name,
      fromThreadId,
      model,
      otherModel,
      baseVersion,
      offer,
      designs,
      lookedAt,
    }) =>
      sql`insert into nook_builds ${sql.insert({
        id: randomUUID(),
        nook_id: nookId,
        name,
        thread_id: threadId,
        from_thread_id: fromThreadId,
        model,
        other_model: otherModel,
        base_version: baseVersion,
        offer,
        designs,
        looked_at: lookedAt,
        created_at: createdAt,
      })}`,
  });

  yield* add(build);
  yield* give(threadId, given);

  return threadId;
}, inTransaction);

export const setLookedAt = Effect.fnUntraced(function* (threadId: string, page: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update nook_builds set looked_at = ${page} where thread_id = ${threadId}`;
});

export const countTry = Effect.fnUntraced(function* (threadId: string, passed: boolean) {
  const sql = yield* SqlClient.SqlClient;

  if (passed) {
    return yield* sql`update nook_builds set failed_tries = 0 where thread_id = ${threadId}`;
  }
  const reply = sql`(
    select coalesce(max(seq), 0) from events
    where thread_id = ${threadId} and type = 'model-responded'
  )`;

  return yield* sql`
    update nook_builds set failed_tries = failed_tries + 1, failed_in = ${reply}
    where thread_id = ${threadId} and failed_in is not ${reply}
  `;
});

export const setState = Effect.fnUntraced(function* (threadId: string, state: Build["state"]) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update nook_builds set state = ${state} where thread_id = ${threadId}`;
});

export const goOn = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update nook_builds set state = 'building', failed_tries = 0 where thread_id = ${threadId}
  `;
});

export const startRound = Effect.fnUntraced(function* (threadId: string, askedFrom: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update nook_builds set asked_from = ${askedFrom}, told = 0
    where thread_id = ${threadId}
  `;
  yield* goOn(threadId);
});

export const giveUpBuilding = Effect.fnUntraced(function* (nookId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update nook_builds set state = 'failed', told = 1
    where nook_id = ${nookId} and state in ('building', 'asking')
  `;
});

export const closeBuild = Effect.fn("nooks.closeBuild")(function* (build: Build) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        update nook_builds set state = 'failed', told = 1 where thread_id = ${build.threadId}
      `;
      yield* tell(build, { state: "failed", text: "", error: null });
    }),
  );
});

export const setBase = Effect.fnUntraced(function* (
  threadId: string,
  { baseVersion, lookedAt }: Pick<Build, "baseVersion" | "lookedAt">,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update nook_builds set base_version = ${baseVersion}, looked_at = ${lookedAt}
    where thread_id = ${threadId}
  `;
});

const mostFailedTries = 5;
const mostSteps = 60;

const stepsIn = Effect.fnUntraced(function* ({ threadId, askedFrom }: Build) {
  const sql = yield* SqlClient.SqlClient;
  const steps = yield* sql`
    select 1 from events
    where thread_id = ${threadId} and type = 'model-responded' and seq >= ${askedFrom}
  `;

  return steps.length;
});

export const isOver = Effect.fn("nooks.isOver")(function* (threadId: string) {
  const build = Option.getOrUndefined(yield* buildIn(threadId));

  if (build === undefined) {
    return false;
  }
  return (
    build.state === "failed" ||
    (build.state === "building" && build.failedTries >= mostFailedTries) ||
    (yield* stepsIn(build)) >= mostSteps
  );
});

const askedIn = Effect.fnUntraced(function* ({ threadId, askedFrom }: Build) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      content: Schema.fromJsonString(Content),
      background: Schema.NullOr(Schema.String),
    }),
    execute: (id) => sql`
      select data -> 'content' as content, data ->> 'background' as background from events
      where thread_id = ${id} and type = 'input' and seq >= ${askedFrom} order by seq
    `,
  });
  const inputs = yield* find(threadId);

  return {
    content: inputs.flatMap(({ content }) => content),
    background: inputs.flatMap(({ background }) => background ?? []),
  };
});

const lastWords = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({
      replied: Schema.BooleanFromBit,
      content: Schema.fromJsonString(
        Schema.Array(
          Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
        ),
      ),
      error: Schema.NullOr(Schema.fromJsonString(ModelFailure)),
    }),
    execute: (id) => sql`
      select ${sql.literal(isReply)} as replied, data -> 'content' as content,
        data -> 'error' as error
      from events where thread_id = ${id} and type = 'model-responded' order by seq desc limit 1
    `,
  });
  const last = Option.getOrUndefined(yield* find(threadId));
  const said = last?.replied === true ? last.content : [];

  return {
    text: said
      .flatMap(({ type, text }) => (type === "text" && text ? [text] : []))
      .join("\n\n")
      .trim(),
    error: last?.error ?? null,
  };
});

const Told = Schema.Struct({
  state: Schema.Literals(["asking", "published", "failed"]),
  text: Schema.String,
  error: Schema.NullOr(Schema.fromJsonString(ModelFailure)),
});

const tell = Effect.fnUntraced(function* (build: Build, told: typeof Told.Type) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const add = SqlSchema.void({
    Request: Told,
    execute: (values) =>
      sql`insert into nook_messages ${sql.insert({
        ...values,
        thread_id: build.fromThreadId,
        build_thread_id: build.threadId,
        created_at: createdAt,
      })}`,
  });

  yield* add(told);
});

export const askThem = Effect.fn("nooks.askThem")(function* (build: Build, question: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* setState(build.threadId, "asking");
      yield* tell(build, { state: "asking", text: question, error: null });
    }),
  );
});

export const tellPublished = Effect.fnUntraced(function* (build: Build, text: string) {
  const sql = yield* SqlClient.SqlClient;

  if (build.state === "published" && !build.told) {
    yield* sql`update nook_builds set told = 1 where thread_id = ${build.threadId}`;
    yield* tell(build, { state: "published", text, error: null });
  }
});

export const waitingFromNooks = Effect.fn("nooks.waitingMessages")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      ...Told.fields,
      seq: Schema.Int,
      id: Id,
      name: Schema.String,
      threadId: Id,
    }),
    execute: (id) => sql`
      select nook_messages.seq, nook_builds.nook_id as id, nook_builds.name,
        nook_builds.thread_id as threadId, nook_messages.state, nook_messages.text,
        nook_messages.error
      from nook_messages join nook_builds on nook_builds.thread_id = nook_messages.build_thread_id
      where nook_messages.thread_id = ${id} and nook_messages.event_id is null
      order by nook_messages.seq
    `,
  });
  const waiting = yield* find(threadId);
  const names = yield* namesOfNooks(waiting.map(({ id }) => id));

  return waiting.map((message) => ({ ...message, name: names.get(message.id) ?? message.name }));
});

export const nookMessageSent = Effect.fn("nooks.messageSent")(function* (
  seq: number,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update nook_messages set event_id = ${eventId} where seq = ${seq}`;
});

export const endBuildTurn = Effect.fn("nooks.endBuildTurn")(function* (threadId: string) {
  const build = Option.getOrUndefined(yield* buildIn(threadId));

  if (build?.state === "published") {
    const { text } = yield* lastWords(threadId);

    return yield* tellPublished(build, text);
  }
  if (build?.state !== "building") {
    return;
  }
  if (build.otherModel === null) {
    yield* setState(threadId, "failed");

    const { error } = yield* lastWords(threadId);

    return yield* tell(build, { state: "failed", text: "", error });
  }
  const { content, background } = yield* askedIn(build);

  yield* setState(threadId, "moved");
  yield* addBuild(
    { ...build, model: build.otherModel, otherModel: null },
    {
      content,
      background: [
        ...background,
        `This was started in thread ${threadId} and not finished. What was written there is in your draft, so look at it before you go on.`,
      ].join("\n\n"),
    },
  );
});
