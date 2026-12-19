import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { type Ask, askedAlike, AskKind, ConnectionKind, ModelProvider } from "@lumkin/api";
import { onPlan, providerNames } from "#model/providers.ts";

const ModelSwitch = Schema.Struct({
  provider: ModelProvider,
  name: Schema.NullOr(Schema.String),
});

export type Kind = typeof AskKind.Type;

export type Asking =
  | { readonly kind: typeof ConnectionKind.Type }
  | { readonly kind: "switch-model"; readonly to: typeof ModelSwitch.Type };

export const declinedResult = "The owner said no.";

const Opened = Schema.Union([
  Schema.Struct({ toolCallId: Schema.String, kind: ConnectionKind }),
  Schema.Struct({
    toolCallId: Schema.String,
    kind: Schema.Literal("switch-model"),
    to: ModelSwitch,
  }),
]);

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${providerNames[provider]}?`
    : name === ""
      ? `Switch back to your ${providerNames[provider]}'s own model?`
      : `Switch to ${name}?`;

const shown = (ask: typeof Opened.Type): typeof Ask.Type =>
  ask.kind === "switch-model"
    ? {
        toolCallId: ask.toolCallId,
        kind: ask.kind,
        question: switchQuestion(ask.to),
        cost: `Each thread's next reply reads it without the cache, which ${onPlan.has(ask.to.provider) ? "uses more of your plan" : "costs more"}.`,
      }
    : ask;

const Answered = Schema.Union([
  Schema.Struct({
    toolCallId: Schema.String,
    answer: Schema.Literals(["declined", "stopped"]),
  }),
  Schema.Struct({
    toolCallId: Schema.String,
    answer: Schema.Literal("connected"),
    account: Schema.NullOr(Schema.String),
    result: Schema.String,
  }),
]);

export const openAsk = Effect.fn("asks.open")(function* (
  threadId: number,
  toolCallId: string,
  asking: Asking,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const { kind, ...rest } = asking;
  const detail = Object.keys(rest).length === 0 ? null : JSON.stringify(rest);

  yield* sql`
    insert into asks (thread_id, tool_call_id, kind, detail, created_at)
    values (${threadId}, ${toolCallId}, ${kind}, ${detail}, ${createdAt})
    on conflict do nothing
  `;
});

export const openAsks = Effect.fn("asks.read")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({ ask: Schema.fromJsonString(Opened) }),
    execute: (id) => sql`
      select json_patch(coalesce(detail, '{}'),
        json_object('toolCallId', tool_call_id, 'kind', kind)) as ask
      from asks where thread_id = ${id} and answer is null order by id
    `,
  });

  return (yield* find(threadId)).map(({ ask }) => shown(ask));
});

export const firstOpenAsk = Effect.fn("asks.firstOpen")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int, eventId: Schema.Int, toolCallId: Schema.String }),
    execute: (id) => sql`
      select asks.id, events.id as eventId, asks.tool_call_id as toolCallId
      from asks join events on events.thread_id = asks.thread_id
        and events.type = 'tool-started'
        and json_extract(events.data, '$.toolCallId') = asks.tool_call_id
      where asks.thread_id = ${id} and asks.answer is null
      order by asks.id limit 1
    `,
  });
  const found = yield* find(threadId);

  if (Option.isNone(found)) {
    return Option.none();
  }
  const { id, eventId, toolCallId } = found.value;
  const ask = (yield* openAsks(threadId)).find((open) => open.toolCallId === toolCallId);

  return Option.map(Option.fromUndefinedOr(ask), (ask) => ({ id, eventId, ask }));
});

export const askGroup = Effect.fn("asks.group")(function* (id: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ thread: Schema.Int, toolCallId: Schema.String }),
    execute: (id) => sql`
      select thread_id as thread, tool_call_id as toolCallId
      from asks where id = ${id} and answer is null
    `,
  });
  const found = yield* find(id);

  if (Option.isNone(found)) {
    return Option.none();
  }
  const { thread, toolCallId } = found.value;
  const open = yield* openAsks(thread);
  const first = open.find((ask) => ask.toolCallId === toolCallId);

  if (first === undefined) {
    return Option.none();
  }
  const rest = open.filter((ask) => ask !== first && askedAlike(ask, first));

  return Option.some({ thread, first, rest });
});

export const switchAsked = Effect.fn("asks.switchAsked")(function* (
  threadId: number,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({
      detail: Schema.fromJsonString(Schema.Struct({ to: ModelSwitch })),
    }),
    execute: (id) => sql`
      select detail from asks
      where thread_id = ${threadId} and tool_call_id = ${id}
        and kind = 'switch-model' and answer is null
    `,
  });

  return Option.map(yield* find(toolCallId), ({ detail }) => detail.to);
});

export const answerSwitch = Effect.fn("asks.answerSwitch")(function* (
  threadId: number,
  toolCallId: string,
  result: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update asks set answer = 'connected', result = ${result}
    where thread_id = ${threadId} and tool_call_id = ${toolCallId} and answer is null
  `;
});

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

export const closeAsks = Effect.fn("asks.close")(function* (kind: Kind) {
  const sql = yield* SqlClient.SqlClient;
  const close = SqlSchema.findAll({
    Request: AskKind,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (kind) => sql`
      delete from asks where kind = ${kind} and answer is null
      returning thread_id as threadId
    `,
  });

  return [...new Set((yield* close(kind)).map(({ threadId }) => threadId))];
});

export const connectedAsks = Effect.fn("asks.connected")(function* (
  kind: Kind,
  account: string,
  result: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const answer = SqlSchema.findAll({
    Request: AskKind,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (kind) => sql`
      update asks set answer = 'connected', account = ${account}, result = ${result}
      where kind = ${kind} and answer is null
      returning thread_id as threadId
    `,
  });

  return [...new Set((yield* answer(kind)).map(({ threadId }) => threadId))];
});

export const takeAnswered = Effect.fn("asks.take")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const take = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Answered,
    execute: (id) => sql`
      delete from asks where thread_id = ${id} and answer is not null
      returning tool_call_id as toolCallId, answer, account, result
    `,
  });

  return yield* take(threadId);
});
