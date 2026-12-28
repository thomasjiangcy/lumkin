import { randomUUID } from "node:crypto";

import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ModelProvider } from "@lumkin/api/providers.ts";
import { ReasoningEffort } from "@lumkin/api/api.ts";
import { Content } from "@lumkin/api/content.ts";
import { ownerId } from "#people.ts";
import { addInput } from "#thread/queue.ts";
import { startThread } from "#thread/threads.ts";
import { Offer } from "./look.ts";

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
  failedChecks: Schema.Int,
  state: Schema.Literals(["building", "asking", "published", "moved", "failed"]),
  createdAt: Schema.Int,
});
export type Build = typeof Build.Type;

export class AlreadyBuilding extends Data.TaggedError("AlreadyBuilding")<{
  readonly threadId: string;
}> {}

const columns = `nook_id as nookId, name, thread_id as threadId, from_thread_id as fromThreadId,
  model, other_model as otherModel, base_version as baseVersion, offer, designs,
  looked_at as lookedAt, failed_checks as failedChecks, state, created_at as createdAt`;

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

export const refuseIfBuilding = Effect.fnUntraced(function* (nookId: string) {
  const unfinished = (yield* buildsOf(nookId)).find(isUnfinished);

  if (unfinished !== undefined) {
    return yield* new AlreadyBuilding({ threadId: unfinished.threadId });
  }
});

export const addBuild = Effect.fn("nooks.addBuild")(function* (
  build: NewBuild,
  given: { readonly content: typeof Content.Type; readonly background: string },
) {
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
  yield* addInput({ threadId, data: { authorId: yield* ownerId(), ...given } });

  return threadId;
});

export const setLookedAt = Effect.fnUntraced(function* (threadId: string, page: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update nook_builds set looked_at = ${page} where thread_id = ${threadId}`;
});

export const countCheck = Effect.fnUntraced(function* (threadId: string, passed: boolean) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update nook_builds set failed_checks = ${passed ? sql.literal("0") : sql.literal("failed_checks + 1")}
    where thread_id = ${threadId}
  `;
});

export const setState = Effect.fnUntraced(function* (threadId: string, state: Build["state"]) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update nook_builds set state = ${state} where thread_id = ${threadId}`;
});

const mostFailedChecks = 5;

export const isStuck = (threadId: string) =>
  Effect.map(
    buildIn(threadId),
    Option.exists(
      ({ state, failedChecks }) => state === "building" && failedChecks >= mostFailedChecks,
    ),
  );

const lastRound = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      content: Schema.fromJsonString(Content),
      background: Schema.NullOr(Schema.String),
    }),
    execute: (id) => sql`
      select data -> 'content' as content, data ->> 'background' as background
      from events where thread_id = ${id} and type = 'input' order by seq
    `,
  });
  const inputs = yield* find(threadId);
  const round = inputs.slice(inputs.findLastIndex(({ background }) => background !== null));

  return {
    content: round.flatMap(({ content }) => content),
    background: round[0]?.background ?? "",
  };
});

export const endBuildTurn = Effect.fn("nooks.endBuildTurn")(function* (threadId: string) {
  const build = Option.getOrUndefined(yield* buildIn(threadId));

  if (build?.state !== "building") {
    return;
  }
  if (build.otherModel === null) {
    return yield* setState(threadId, "failed");
  }
  const { content, background } = yield* lastRound(threadId);

  yield* setState(threadId, "moved");
  yield* addBuild(
    { ...build, model: build.otherModel, otherModel: null },
    {
      content,
      background: `${background}\n\nThis was started in thread ${threadId} and not finished. What was written there is in your draft, so look at it before you go on.`,
    },
  );
});
