import { randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import {
  Ask,
  AskKind,
  type ConnectionKind,
  Disconnecting,
  ModelSwitch,
  type PermissionProblem,
} from "@lumkin/api";
import { Connected, type PermissionAsked } from "@lumkin/api/providers.ts";

export type Kind = typeof AskKind.Type;

export type Asking =
  | { readonly kind: typeof ConnectionKind.Type | "sign-ins"; readonly message?: string }
  | { readonly kind: "invite"; readonly name: string; readonly message: string }
  | { readonly kind: "switch-model"; readonly to: typeof ModelSwitch.Type }
  | { readonly kind: "disconnect"; readonly from: typeof Disconnecting.Type }
  | ({ readonly kind: "permission" } & typeof PermissionAsked.Type);

const Answered = Schema.Union([
  Schema.Struct({
    toolCallId: Schema.String,
    answer: Schema.Literal("declined"),
    result: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    toolCallId: Schema.String,
    answer: Schema.Literal("connected"),
    connected: Schema.NullOr(Schema.fromJsonString(Connected)),
    result: Schema.String,
  }),
]);

export const openAsk = Effect.fn("asks.open")(function* (
  threadId: string,
  toolCallId: string,
  asking: Asking,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const { kind, ...rest } = asking;
  const detail = Object.keys(rest).length === 0 ? null : JSON.stringify(rest);
  const opened = yield* sql`
    insert into asks (id, thread_id, tool_call_id, kind, detail, created_at)
    select ${randomUUID()}, ${threadId}, ${toolCallId}, ${kind}, ${detail}, ${createdAt}
    where not exists (
      select 1 from asks
      where thread_id = ${threadId} and kind = ${kind} and answer is null
        and json_remove(coalesce(detail, '{}'), '$.problem', '$.message')
          = json_remove(coalesce(${detail}, '{}'), '$.problem', '$.message')
    )
    on conflict do nothing
    returning id
  `;

  return opened.length > 0;
});

export const openAsks = Effect.fn("asks.read")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ ask: Schema.fromJsonString(Ask) }),
    execute: (id) => sql`
      select json_patch(coalesce(detail, '{}'),
        json_object('id', id, 'toolCallId', tool_call_id, 'kind', kind)) as ask
      from asks where thread_id = ${id} and answer is null
      order by created_at, (select seq from events where events.thread_id = asks.thread_id
        and events.type = 'tool-started'
        and json_extract(events.data, '$.toolCallId') = asks.tool_call_id)
    `,
  });

  return (yield* find(threadId)).map(({ ask }) => ask);
});

export const allOpenAsks = Effect.fn("asks.allOpen")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ thread: Id, ask: Schema.fromJsonString(Ask) }),
    execute: () => sql`
      select thread_id as thread, json_patch(coalesce(detail, '{}'),
        json_object('id', id, 'toolCallId', tool_call_id, 'kind', kind)) as ask
      from asks where answer is null
      order by created_at, rowid
    `,
  });

  return yield* find();
});

export const openCards = Effect.fn("asks.openCards")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ eventId: Id, toolCallId: Schema.String }),
    execute: (id) => sql`
      select events.id as eventId, asks.tool_call_id as toolCallId
      from asks join events on events.thread_id = asks.thread_id
        and events.type = 'tool-started'
        and json_extract(events.data, '$.toolCallId') = asks.tool_call_id
      where asks.thread_id = ${id} and asks.answer is null
      order by events.seq
    `,
  });
  const open = yield* openAsks(threadId);

  return (yield* find(threadId)).flatMap(({ eventId, toolCallId }) => {
    const ask = open.find((open) => open.toolCallId === toolCallId);
    return ask === undefined ? [] : [{ eventId, ask }];
  });
});

export const threadsAsking = Effect.fn("asks.threadsAsking")(function* (kind: Kind) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: AskKind,
    Result: Schema.Struct({ threadId: Id }),
    execute: (kind) => sql`
      select distinct thread_id as threadId from asks where kind = ${kind} and answer is null
    `,
  });

  return (yield* find(kind)).map(({ threadId }) => threadId);
});

export const askById = Effect.fn("asks.byId")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ thread: Id, toolCallId: Schema.String }),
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
  const ask = (yield* openAsks(thread)).find((ask) => ask.toolCallId === toolCallId);

  return ask === undefined ? Option.none() : Option.some({ thread, ask });
});

export const switchAsked = Effect.fn("asks.switchAsked")(function* (
  threadId: string,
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

export const disconnectAsked = Effect.fn("asks.disconnectAsked")(function* (
  threadId: string,
  toolCallId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({
      detail: Schema.fromJsonString(Schema.Struct({ from: Disconnecting })),
    }),
    execute: (id) => sql`
      select detail from asks
      where thread_id = ${threadId} and tool_call_id = ${id}
        and kind = 'disconnect' and answer is null
    `,
  });

  return Option.map(yield* find(toolCallId), ({ detail }) => detail.from);
});

export const flagPermission = Effect.fn("asks.flagPermission")(function* (
  id: string,
  problem: typeof PermissionProblem.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const flag = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ threadId: Id }),
    execute: (id) => sql`
      update asks set detail = json_set(detail, '$.problem', json(${JSON.stringify(problem)}))
      where id = ${id} and kind = 'permission' and answer is null
      returning thread_id as threadId
    `,
  });

  return Option.map(yield* flag(id), ({ threadId }) => threadId);
});

export const acceptAsk = Effect.fn("asks.accept")(function* (
  threadId: string,
  toolCallId: string,
  result: string,
  connected?: typeof Connected.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const detail = connected === undefined ? null : JSON.stringify(connected);
  const accepted = yield* sql`
    update asks set answer = 'connected', detail = ${detail}, result = ${result}
    where thread_id = ${threadId} and tool_call_id = ${toolCallId} and answer is null
    returning id
  `;

  return accepted.length > 0;
});

export const declineAsk = Effect.fn("asks.decline")(function* (
  threadId: string,
  toolCallId: string,
  result: string | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const answered = yield* sql`
    update asks set answer = 'declined', result = ${result}
    where thread_id = ${threadId} and answer is null and tool_call_id = ${toolCallId}
    returning id
  `;

  return answered.length > 0;
});

export const connectedAsks = Effect.fn("asks.connected")(function* (
  kind: Kind,
  connected: typeof Connected.Type,
  result: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const answer = SqlSchema.findAll({
    Request: AskKind,
    Result: Schema.Struct({ threadId: Id }),
    execute: (kind) => sql`
      update asks set answer = 'connected', detail = ${JSON.stringify(connected)}, result = ${result}
      where kind = ${kind} and answer is null
      returning thread_id as threadId
    `,
  });

  return [...new Set((yield* answer(kind)).map(({ threadId }) => threadId))];
});

export const takeAnswered = Effect.fn("asks.take")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const take = SqlSchema.findAll({
    Request: Id,
    Result: Answered,
    execute: (id) => sql`
      delete from asks where thread_id = ${id} and answer is not null
      returning tool_call_id as toolCallId, answer, detail as connected, result
    `,
  });

  return yield* take(threadId);
});
