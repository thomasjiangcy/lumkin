import { Schema } from "effect";

export const ModelProvider = Schema.Literals([
  "claude_plan",
  "chatgpt_plan",
  "anthropic_api",
  "openai_api",
]);

export const TranscriptionService = Schema.Literals(["cloudflare_workers_ai"]);

export const TranscriptionProvider = Schema.Literals(["local", ...TranscriptionService.literals]);

export const TranscriptionProblem = Schema.Literals(["refused", "account"]);

export const Connected = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model"), provider: ModelProvider }),
  Schema.Struct({ kind: Schema.Literal("google"), account: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("telegram"), account: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("search") }),
  Schema.Struct({ kind: Schema.Literal("transcription") }),
  Schema.Struct({ kind: Schema.Literal("machine"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("ios") }),
  Schema.Struct({ kind: Schema.Literal("large-files") }),
  Schema.Struct({
    kind: Schema.Literal("files"),
    did: Schema.Literals(["moved", "deleted-old", "changed-key"]),
  }),
  Schema.Struct({ kind: Schema.Literal("invite"), name: Schema.String }),
]);
