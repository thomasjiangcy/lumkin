import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Ask, Capability, ModelProvider, type ModelSwitch } from "@lumkin/api";

import { currentProvider } from "#model/models.ts";

export type Capability = typeof Capability.Type;

export const declinedResult = "The owner said no.";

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

export const firstOpenAsk = Effect.fn("asks.firstOpen")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({
      id: Schema.Int,
      toolCallId: Schema.String,
      capability: Capability,
      eventId: Schema.Int,
    }),
    execute: (id) => sql`
      select asks.id, asks.tool_call_id as toolCallId, asks.capability, events.id as eventId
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
  const switching = yield* switchFor(threadId, found.value.toolCallId);

  return Option.some({ ...found.value, switching: Option.getOrNull(switching) });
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
  const rest = open.filter(
    (ask) =>
      ask !== first &&
      ask.capability === first.capability &&
      JSON.stringify(ask.switching) === JSON.stringify(first.switching),
  );

  return Option.some({ thread, first, rest });
});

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

export const connectedAsks = Effect.fn("asks.connected")(function* (
  capability: Capability,
  account: string,
  result: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const answer = SqlSchema.findAll({
    Request: Capability,
    Result: Schema.Struct({ threadId: Schema.Int }),
    execute: (capability) => sql`
      update asks set answer = 'connected', account = ${account}, result = ${result}
      where capability = ${capability} and answer is null
      returning thread_id as threadId
    `,
  });

  return [...new Set((yield* answer(capability)).map(({ threadId }) => threadId))];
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
