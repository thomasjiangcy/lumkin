import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Ask, Capability, ModelProvider } from "@lumkin/api";

export type Capability = typeof Capability.Type;

const Answered = Schema.Struct({
  toolCallId: Schema.String,
  capability: Capability,
  answer: Schema.Literals(["declined", "stopped", "connected"]),
  account: Schema.NullOr(Schema.String),
  switchTo: Schema.NullOr(ModelProvider),
});

/**
 * Asks the owner to connect `capability` for the call, or to switch to the model `switchTo`. Once
 * is enough: asked again, nothing changes.
 */
export const openAsk = Effect.fn("asks.open")(function* (
  threadId: number,
  toolCallId: string,
  capability: Capability,
  switchTo?: typeof ModelProvider.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into asks (thread_id, tool_call_id, capability, switch_to, created_at)
    values (${threadId}, ${toolCallId}, ${capability}, ${switchTo ?? null}, ${createdAt})
    on conflict do nothing
  `;
});

/** What the thread is waiting on the owner to connect, in the order it asked. */
export const openAsks = Effect.fn("asks.read")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({
      ...Ask.mapFields(({ toolCallId, capability }) => ({ toolCallId, capability })).fields,
      switching: Schema.NullOr(ModelProvider),
    }),
    execute: (id) => sql`
      select tool_call_id as toolCallId, capability, switch_to as switching from asks
      where thread_id = ${id} and answer is null order by id
    `,
  });

  return (yield* find(threadId)).map(({ switching, ...ask }): typeof Ask.Type =>
    switching === null ? ask : { ...ask, switching },
  );
});

/** The model the thread's open ask for `toolCallId` is to switch to, if there is one. */
export const switchAsked = Effect.fn("asks.switchAsked")(function* (
  threadId: number,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ switchTo: ModelProvider }),
    execute: (id) => sql`
      select switch_to as switchTo from asks
      where thread_id = ${threadId} and tool_call_id = ${id}
        and answer is null and switch_to is not null
    `,
  });

  return (yield* find(toolCallId)).pipe(Option.map(({ switchTo }) => switchTo));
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
      returning tool_call_id as toolCallId, capability, answer, account, switch_to as switchTo
    `,
  });

  return yield* take(threadId);
});
