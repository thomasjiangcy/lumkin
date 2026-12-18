import { Schema, Tuple } from "effect";

import { Content } from "./content.ts";

export const turnFinished = "turn-finished";

const Usage = Schema.Struct({
  input: Schema.Int,
  output: Schema.Int,
  cacheRead: Schema.Int,
  cacheWrite: Schema.Int,
  reasoning: Schema.optionalKey(Schema.Int),
});

const ProviderData = Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.Json)));

export const Input = Schema.Struct({
  queueId: Schema.Int,
  authorId: Schema.Int,
  receivedAt: Schema.Int,
  content: Content,
});

export const ModelFailure = Schema.Struct({
  message: Schema.String,
  retryable: Schema.Boolean,
  reason: Schema.optionalKey(Schema.String),
  resetAt: Schema.optionalKey(Schema.Int),
  said: Schema.optionalKey(Schema.String),
  next: Schema.optionalKey(Schema.NullOr(Schema.String)),
  detail: Schema.optionalKey(Schema.Boolean),
  reconnect: Schema.optionalKey(Schema.Struct({ connection: Schema.String, label: Schema.String })),
});

export const ModelResponded = Schema.Struct({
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
  error: Schema.optionalKey(ModelFailure),
});

export const ToolStarted = Schema.Struct({
  toolCallId: Schema.String,
  name: Schema.String,
  arguments: Schema.Json,
});

export const ToolFinished = Schema.Struct({
  toolCallId: Schema.String,
  content: Content,
  isError: Schema.Boolean,
  answer: Schema.optionalKey(Schema.Literals(["yes", "no"])),
  account: Schema.optionalKey(Schema.String),
});

export const stoppedResult = "Stopped before it finished.";

export const TurnFinished = Schema.Struct({
  reason: Schema.Literals(["done", "failed", "stopped"]),
});

export const Compacted = Schema.Struct({
  upTo: Schema.Int,
  summary: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  usage: Usage,
});

const plainKind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data });

export const logged = Tuple.map(
  Schema.fieldsAssign({ id: Schema.Int, threadId: Schema.Int, createdAt: Schema.Int }),
);

export const PlainEvent = Schema.Union([
  plainKind("input", Input),
  plainKind("model-responded", ModelResponded),
  plainKind("tool-started", ToolStarted),
  plainKind("tool-finished", ToolFinished),
  plainKind(turnFinished, TurnFinished),
  plainKind("compacted", Compacted),
]).mapMembers(logged);
