import { randomUUID } from "node:crypto";

import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import type { Fragment } from "effect/sql/Statement";

import { Id } from "@lumkin/api/ids.ts";
import {
  Ask,
  AskKind,
  type ConnectionKind,
  Disconnecting,
  ModelSwitch,
  type PermissionProblem,
  Sharing,
} from "@lumkin/api";
import { CredentialsAsked } from "@lumkin/api/credentials.ts";
import type { HandingOver } from "@lumkin/api/live.ts";
import type { Connected, PermissionAsked } from "@lumkin/api/providers.ts";
import { addToQueue } from "./queue.ts";

export type Kind = typeof AskKind.Type;

export type Asking =
  | { readonly kind: typeof ConnectionKind.Type | "sign-ins"; readonly message?: string }
  | { readonly kind: "invite"; readonly name: string; readonly message: string }
  | { readonly kind: "switch-model"; readonly to: typeof ModelSwitch.Type }
  | { readonly kind: "disconnect"; readonly from: typeof Disconnecting.Type }
  | ({ readonly kind: "share" } & typeof Sharing.Type)
  | ({ readonly kind: "permission" } & typeof PermissionAsked.Type)
  | ({ readonly kind: "credentials" } & typeof CredentialsAsked.Type)
  | ({ readonly kind: "hand-over" } & typeof HandingOver.Type)
  | {
      readonly kind: "google-drive";
      readonly page: string;
      readonly account?: string;
      readonly neededBy?: string;
      readonly askedOperator?: true;
    };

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
      where thread_id = ${threadId} and kind = ${kind}
        and json_remove(coalesce(detail, '{}'), '$.problem', '$.message')
          = json_remove(coalesce(${detail}, '{}'), '$.problem', '$.message')
    )
    and not exists (
      select 1 from queue where thread_id = ${threadId} and kind = 'card-answer'
        and data ->> '$.answered.toolCallId' = ${toolCallId}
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
      from asks where thread_id = ${id}
        and detail ->> '$.askedOperator' is null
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
      from asks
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
      where asks.thread_id = ${id}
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
      select distinct thread_id as threadId from asks where kind = ${kind}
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
      from asks where id = ${id}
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

const askedIn = <A>(kind: Kind, detail: Schema.Codec<A, unknown>) =>
  Effect.fnUntraced(function* (threadId: string, toolCallId: string) {
    const sql = yield* SqlClient.SqlClient;
    const find = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Schema.Struct({ detail: Schema.fromJsonString(detail) }),
      execute: (id) => sql`
        select detail from asks
        where thread_id = ${threadId} and tool_call_id = ${id} and kind = ${kind}
      `,
    });

    return Option.map(yield* find(toolCallId), ({ detail }) => detail);
  });

export const switchAsked = askedIn("switch-model", Schema.Struct({ to: ModelSwitch }));
export const disconnectAsked = askedIn("disconnect", Schema.Struct({ from: Disconnecting }));
export const shareAsked = askedIn("share", Sharing);
export const credentialsAsked = askedIn("credentials", CredentialsAsked);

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
      where id = ${id} and kind = 'permission'
      returning thread_id as threadId
    `,
  });

  return Option.map(yield* flag(id), ({ threadId }) => threadId);
});

type Answer =
  | { readonly answer: "declined"; readonly result?: string | undefined; readonly quiet: boolean }
  | {
      readonly answer: "connected";
      readonly result: string;
      readonly connected?: typeof Connected.Type | undefined;
      readonly quiet?: boolean | undefined;
    };

const answered = (toolCallId: string, { answer, ...given }: Answer) => ({
  kind: "card-answer" as const,
  data: {
    answered: {
      toolCallId,
      answer,
      ...(given.result === undefined ? {} : { result: given.result }),
      ...("connected" in given && given.connected !== undefined
        ? { connected: given.connected }
        : {}),
    },
    ...(given.quiet === true ? { quiet: true } : {}),
  },
});

const answerAsks = Effect.fnUntraced(function* (which: Fragment, answer: Answer) {
  const sql = yield* SqlClient.SqlClient;
  const close = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ threadId: Id, toolCallId: Schema.String }),
    execute: () => sql`
      delete from asks where ${which} returning thread_id as threadId, tool_call_id as toolCallId
    `,
  });

  return yield* sql.withTransaction(
    Effect.tap(close(undefined), (closed) =>
      Effect.forEach(closed, ({ threadId, toolCallId }) =>
        addToQueue(threadId, answered(toolCallId, answer)),
      ),
    ),
  );
});

const answerAsk = Effect.fnUntraced(function* (
  threadId: string,
  toolCallId: string,
  answer: Answer,
) {
  const sql = yield* SqlClient.SqlClient;
  const closed = yield* answerAsks(
    sql`thread_id = ${threadId} and tool_call_id = ${toolCallId}`,
    answer,
  );

  return closed.length > 0;
});

export const acceptAsk = Effect.fn("asks.accept")(
  (
    threadId: string,
    toolCallId: string,
    result: string,
    connected?: typeof Connected.Type,
    quiet?: boolean,
  ) => answerAsk(threadId, toolCallId, { answer: "connected", result, connected, quiet }),
);

export const declineAsk = Effect.fn("asks.decline")(
  (threadId: string, toolCallId: string, result?: string) =>
    answerAsk(threadId, toolCallId, { answer: "declined", result, quiet: true }),
);

const handOversIn = (sql: SqlClient.SqlClient, threadId: string) =>
  sql`thread_id = ${threadId} and kind = 'hand-over'`;

export const asksToHandOver = Effect.fn("asks.toHandOver")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  return (yield* sql`select 1 from asks where ${handOversIn(sql, threadId)}`).length > 0;
});

export const answerHandOvers = Effect.fn("asks.answerHandOvers")(function* (
  threadId: string,
  answer: Answer,
) {
  const sql = yield* SqlClient.SqlClient;

  return (yield* answerAsks(handOversIn(sql, threadId), answer)).length > 0;
});

export const failAsk = Effect.fn("asks.fail")(
  (threadId: string, toolCallId: string, result: string) =>
    answerAsk(threadId, toolCallId, { answer: "declined", result, quiet: false }),
);

export const connectedAsks = Effect.fn("asks.connected")(function* (
  kind: Kind | (typeof Connected.Type)["kind"],
  connected: typeof Connected.Type,
  result: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const closed = yield* answerAsks(sql`kind = ${kind}`, { answer: "connected", result, connected });

  return [...new Set(closed.map(({ threadId }) => threadId))];
});
