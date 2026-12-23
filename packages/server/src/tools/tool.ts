import { Data, type Effect, type Schema } from "effect";
import { Tool as AiTool } from "effect/ai";

import type { Content } from "@lumkin/api/content.ts";
import type { Asking } from "#thread/asks.ts";

export type ToolContext = {
  readonly threadId: string;
  readonly callId: string;
};

export class ToolFailed extends Data.TaggedError("ToolFailed")<{ readonly message: string }> {}

export class AskOwner extends Data.TaggedError("AskOwner")<{ readonly asking: Asking }> {}

export type Arguments = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

export type Tool<Parameters extends Arguments = Arguments, R = never> = {
  readonly name: string;
  readonly description: string;
  readonly parameters: Parameters;
  readonly replay: "safe" | "unsafe";
  readonly execution?: "sequential" | "parallel";
  readonly skippable?: boolean;
  readonly limitsItself?: boolean;
  run(
    args: Parameters["Type"],
    context: ToolContext,
  ): Effect.Effect<typeof Content.Type, ToolFailed | AskOwner, R>;
};

export const text = (text: string): typeof Content.Type => [{ type: "text", text }];

export const noArguments = AiTool.EmptyParams;

export const makeTool = <Parameters extends Arguments, R = never>(tool: Tool<Parameters, R>) =>
  tool;
