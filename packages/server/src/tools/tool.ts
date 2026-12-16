import { Data, type Effect, type Schema } from "effect";
import { Tool as AiTool } from "effect/ai";

import type { Content } from "@lumkin/api/content.ts";
import type { Capability } from "#thread/asks.ts";

export type ToolContext = {
  readonly threadId: number;
  readonly callId: string;
};

export class ToolFailed extends Data.TaggedError("ToolFailed")<{ readonly message: string }> {}

export class NotConnected extends Data.TaggedError("NotConnected")<{
  readonly capability: Capability;
}> {}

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
  run(
    args: Parameters["Type"],
    context: ToolContext,
  ): Effect.Effect<typeof Content.Type, ToolFailed | NotConnected, R>;
};

export const text = (text: string): typeof Content.Type => [{ type: "text", text }];

export const noArguments = AiTool.EmptyParams;

export const makeTool = <Parameters extends Arguments, R = never>(tool: Tool<Parameters, R>) =>
  tool;
