import { Schema, Tuple } from "effect";

import { Content } from "./content.ts";

// What each event in a thread's log holds. The server stores them, and the API sends them.

/** Events up to this one belong to the same turn. The next input starts another. */
export const turnFinished = "turn-finished";

const Usage = Schema.Struct({
  input: Schema.Int,
  output: Schema.Int,
  cacheRead: Schema.Int,
  cacheWrite: Schema.Int,
  reasoning: Schema.optionalKey(Schema.Int),
});

// Whatever a provider needs to have sent back as it was, such as signatures, keyed by provider.
const ProviderData = Schema.optionalKey(Schema.Record(Schema.String, Schema.NullOr(Schema.Json)));

/** Received from outside, in the order it was taken from the queue. */
export const Input = Schema.Struct({
  queueId: Schema.Int,
  /** Who wrote it: one of the people Lumkin knows. */
  authorId: Schema.Int,
  receivedAt: Schema.Int,
  content: Content,
});

/** One model call. Failed and stopped calls are kept, but not sent to a model again. */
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
  error: Schema.optionalKey(
    Schema.Struct({
      message: Schema.String,
      retryable: Schema.Boolean,
      // Effect's name for what went wrong, such as "QuotaExhaustedError", or "TimeoutError".
      reason: Schema.optionalKey(Schema.String),
      // When the provider says it can be asked again, in milliseconds since the epoch.
      resetAt: Schema.optionalKey(Schema.Int),
    }),
  ),
});

/** Recorded before a tool runs, so that a tool with an unknown outcome can be told apart. */
export const ToolStarted = Schema.Struct({
  toolCallId: Schema.String,
  name: Schema.String,
  arguments: Schema.Json,
});

export const ToolFinished = Schema.Struct({
  toolCallId: Schema.String,
  content: Content,
  isError: Schema.Boolean,
});

/** What a tool that was running when its turn was stopped gives back. */
export const stoppedResult = "Stopped before it finished.";

export const TurnFinished = Schema.Struct({
  reason: Schema.Literals(["done", "failed", "stopped"]),
});

/** Takes the place of every event up to and including `upTo` when building a prompt. */
export const Compacted = Schema.Struct({
  upTo: Schema.Int,
  summary: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  usage: Usage,
});

const plainKind = <const Type extends string, Data extends Schema.Top>(type: Type, data: Data) =>
  Schema.Struct({ type: Schema.Literal(type), data });

/** Where an event is in the log. */
export const logged = Tuple.map(
  Schema.fieldsAssign({ id: Schema.Int, threadId: Schema.Int, createdAt: Schema.Int }),
);

/** The events, as the API sends them. */
export const PlainEvent = Schema.Union([
  plainKind("input", Input),
  plainKind("model-responded", ModelResponded),
  plainKind("tool-started", ToolStarted),
  plainKind("tool-finished", ToolFinished),
  plainKind(turnFinished, TurnFinished),
  plainKind("compacted", Compacted),
]).mapMembers(logged);
