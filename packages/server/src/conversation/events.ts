import { Clock, Data, Effect, Option, Schema, Tuple } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { File } from "#files/file.ts";
import type { Claim } from "./claims.ts";

/** Events up to this one belong to the same turn. The next input starts another. */
export const turnFinished = "turn-finished";

export const Text = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String,
});

export const Content = Schema.Array(Schema.Union([Text, File]));

const Usage = Schema.Struct({
  input: Schema.Int,
  output: Schema.Int,
  cacheRead: Schema.Int,
  cacheWrite: Schema.Int,
  reasoning: Schema.optionalKey(Schema.Int),
});

// Whatever a provider needs to have sent back as it was, such as signatures, keyed by provider.
const ProviderData = Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.Json)));

/** Received from outside, in the order it was taken from the inbox. */
const Input = Schema.Struct({
  inboxId: Schema.Int,
  receivedAt: Schema.Int,
  content: Content,
});

/** One model call. Failed and stopped calls are kept, but not sent to a model again. */
const ModelResponded = Schema.Struct({
  api: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  content: Schema.Array(
    Schema.Union([
      Schema.Struct({
        type: Schema.Literal("text"),
        text: Schema.String,
        providerData: ProviderData,
      }),
      Schema.Struct({
        type: Schema.Literal("thinking"),
        thinking: Schema.String,
        providerData: ProviderData,
      }),
      Schema.Struct({
        type: Schema.Literal("toolCall"),
        id: Schema.String,
        name: Schema.String,
        arguments: Schema.Json,
        providerData: ProviderData,
      }),
    ]),
  ),
  usage: Usage,
  stopReason: Schema.Literals(["stop", "length", "toolUse", "error", "aborted"]),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String, retryable: Schema.Boolean })),
});

/** Recorded before a tool runs, so that a tool with an unknown outcome can be told apart. */
const ToolStarted = Schema.Struct({
  toolCallId: Schema.String,
  name: Schema.String,
  arguments: Schema.Json,
});

const ToolFinished = Schema.Struct({
  toolCallId: Schema.String,
  content: Content,
  isError: Schema.Boolean,
});

const TurnFinished = Schema.Struct({
  reason: Schema.Literals(["done", "failed", "stopped"]),
});

/** Takes the place of every event up to and including `upTo` when building a prompt. */
const Compacted = Schema.Struct({
  upTo: Schema.Int,
  summary: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  usage: Usage,
});

// Stored as JSON text.
const kind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data: Schema.fromJsonString(data) });

const plainKind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data });

const NewEvent = Schema.Union([
  kind("input", Input),
  kind("model-responded", ModelResponded),
  kind("tool-started", ToolStarted),
  kind("tool-finished", ToolFinished),
  kind(turnFinished, TurnFinished),
  kind("compacted", Compacted),
]);

const logged = Tuple.map(
  Schema.fieldsAssign({ id: Schema.Int, conversationId: Schema.Int, createdAt: Schema.Int }),
);

export const Event = NewEvent.mapMembers(logged);

/** The same events with their data as objects, as the API sends them. */
export const PlainEvent = Schema.Union([
  plainKind("input", Input),
  plainKind("model-responded", ModelResponded),
  plainKind("tool-started", ToolStarted),
  plainKind("tool-finished", ToolFinished),
  plainKind(turnFinished, TurnFinished),
  plainKind("compacted", Compacted),
]).mapMembers(logged);

export type NewEvent = typeof NewEvent.Type;
export type Event = typeof Event.Type;

export class ClaimLost extends Data.TaggedError("ClaimLost")<{
  readonly conversationId: number;
}> {}

/** Checks the claim in the same statement, so it cannot be lost in between. */
export const appendEvent = Effect.fn("events.append")(function* (
  { id, conversationId }: Claim,
  event: NewEvent,
) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOneOption({
    Request: NewEvent,
    Result: Event,
    execute: ({ type, data }) => sql`
      insert into events (conversation_id, type, data, created_at)
      select conversation_id, ${type}, ${data}, ${createdAt} from claims where id = ${id}
      returning id, conversation_id as conversationId, type, data, created_at as createdAt
    `,
  });

  return yield* Option.match(yield* insert(event), {
    onNone: () => new ClaimLost({ conversationId }),
    onSome: Effect.succeed,
  });
});

/** In the order they happened. */
export const readEvents = Effect.fn("events.read")(function* (conversationId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      select id, conversation_id as conversationId, type, data, created_at as createdAt
      from events where conversation_id = ${id} order by id
    `,
  });

  return yield* find(conversationId);
});
