import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Ask, Capability, ModelProvider, type ModelSwitch } from "@lumkin/api";

import { currentProvider } from "#model/models.ts";

export type Capability = typeof Capability.Type;

const Answered = Schema.Struct({
  toolCallId: Schema.String,
  capability: Capability,
  answer: Schema.Literals(["declined", "stopped", "connected"]),
  account: Schema.NullOr(Schema.String),
});

/** Asks the owner about `capability` for the call. Once is enough: asked again, nothing changes. */
export const openAsk = Effect.fn("asks.open")(function* (
  threadId: number,
  toolCallId: string,
  capability: Capability,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into asks (thread_id, tool_call_id, capability, created_at)
    values (${threadId}, ${toolCallId}, ${capability}, ${createdAt})
    on conflict do nothing
  `;
});

/** The model setting that the call `toolCallId` asked the owner to change, read from the call. */
export const askedChange = Effect.fn("asks.askedChange")(function* (
  threadId: number,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({
      key: Schema.Literals(["model.provider", "model.name"]),
      value: Schema.String,
    }),
    execute: (id) => sql`
      select json_extract(data, '$.arguments.key') as key,
        json_extract(data, '$.arguments.value') as value
      from events
      where thread_id = ${threadId} and type = 'tool-started'
        and json_extract(data, '$.toolCallId') = ${id}
        and json_extract(data, '$.name') = 'change_setting'
        and json_extract(data, '$.arguments.key') in ('model.provider', 'model.name')
    `,
  });

  return yield* find(toolCallId);
});

/** The switch of model that the call `toolCallId` asked the owner about. */
const switchFor = Effect.fn("asks.switchFor")(function* (threadId: number, toolCallId: string) {
  const change = yield* askedChange(threadId, toolCallId);

  if (Option.isNone(change)) {
    return Option.none<typeof ModelSwitch.Type>();
  }
  const { key, value } = change.value;

  if (key === "model.provider") {
    return Option.map(Option.liftPredicate(value, Schema.is(ModelProvider)), (provider) => ({
      provider,
      name: null,
    }));
  }
  const provider = yield* currentProvider;

  return Option.map(Option.fromUndefinedOr(provider), (provider) => ({ provider, name: value }));
});

/** What the thread is waiting on the owner for, in the order it asked. */
export const openAsks = Effect.fn("asks.read")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Ask.mapFields(({ toolCallId, capability }) => ({ toolCallId, capability })),
    execute: (id) => sql`
      select tool_call_id as toolCallId, capability
      from asks where thread_id = ${id} and answer is null order by id
    `,
  });

  return yield* Effect.forEach(yield* find(threadId), (ask) =>
    Effect.map(
      switchFor(threadId, ask.toolCallId),
      Option.match({
        onNone: (): typeof Ask.Type => ask,
        onSome: (switching): typeof Ask.Type => ({ ...ask, switching }),
      }),
    ),
  );
});

/** The switch the thread's open ask for `toolCallId` is for, if there is one. */
export const switchAsked = Effect.fn("asks.switchAsked")(function* (
  threadId: number,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const open = yield* sql`
    select 1 from asks
    where thread_id = ${threadId} and tool_call_id = ${toolCallId} and answer is null
  `;

  return open.length === 0
    ? Option.none<typeof ModelSwitch.Type>()
    : yield* switchFor(threadId, toolCallId);
});

/** The owner said to switch, so the call that asked goes on. */
export const answerSwitch = Effect.fn("asks.answerSwitch")(function* (
  threadId: number,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update asks set answer = 'connected'
    where thread_id = ${threadId} and tool_call_id = ${toolCallId} and answer is null
  `;
});

/**
 * Answers the thread's open asks, or only the one for `toolCallId`. Returns whether any was open.
 * A worker then finishes the calls they were for.
 */
export const answerAsks = Effect.fn("asks.answer")(function* (
  threadId: number,
  answer: "declined" | "stopped",
  toolCallId?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const answered = yield* sql`
    update asks set answer = ${answer}
    where thread_id = ${threadId} and answer is null
      and (${toolCallId ?? null} is null or tool_call_id = ${toolCallId ?? null})
    returning id
  `;

  return answered.length > 0;
});

/** Once `capability` is connected, nothing waits for it. Returns the threads that were waiting. */
export const closeAsks = Effect.fn("asks.close")(function* (capability: Capability) {
  const sql = yield* SqlClient.SqlClient;
  const close = SqlSchema.findAll({
    Request: Capability,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (capability) => sql`
      delete from asks where capability = ${capability} and answer is null
      returning thread_id as threadId
    `,
  });

  return [...new Set((yield* close(capability)).map(({ threadId }) => threadId))];
});

/**
 * Once the owner connects `account` for `capability`, every call waiting for it is answered with
 * the account. Returns the threads that were waiting.
 */
export const connectedAsks = Effect.fn("asks.connected")(function* (
  capability: Capability,
  account: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const answer = SqlSchema.findAll({
    Request: Capability,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (capability) => sql`
      update asks set answer = 'connected', account = ${account}
      where capability = ${capability} and answer is null
      returning thread_id as threadId
    `,
  });

  return [...new Set((yield* answer(capability)).map(({ threadId }) => threadId))];
});

/** The thread's answered asks, which are gone once read. For the worker to finish their calls. */
export const takeAnswered = Effect.fn("asks.take")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const take = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Answered,
    execute: (id) => sql`
      delete from asks where thread_id = ${id} and answer is not null
      returning tool_call_id as toolCallId, capability, answer, account
    `,
  });

  return yield* take(threadId);
});
