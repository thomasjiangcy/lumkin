import { Data, type Effect, type Schema } from "effect";
import { Tool as AiTool } from "effect/ai";

import type { Content, StoredFile } from "@lumkin/api/content.ts";
import type { Page, Poll, TouchedFile } from "@lumkin/api/events.ts";
import type { Asking } from "#thread/asks.ts";

export type ToolContext = {
  readonly threadId: string;
  readonly callId: string;
};

export class ToolFailed extends Data.TaggedError("ToolFailed")<{ readonly message: string }> {}

export class AskOwner extends Data.TaggedError("AskOwner")<{
  readonly asking: Asking;
  readonly result?: string | undefined;
}> {}

export type Arguments = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

export type ContentWithFacts = {
  readonly content: typeof Content.Type;
  readonly sent?: ReadonlyArray<typeof StoredFile.Type>;
  readonly originals?: boolean;
  readonly pages?: ReadonlyArray<typeof Page.Type>;
  readonly file?: typeof TouchedFile.Type;
  readonly thread?: string;
  readonly held?: string;
  readonly reacted?: { readonly to: string; readonly reaction: string };
  readonly poll?: typeof Poll.Type;
};

export type ToolResult = typeof Content.Type | ContentWithFacts;

export type Tool<
  Parameters extends Arguments = Arguments,
  R = never,
  Result extends ToolResult = ToolResult,
> = {
  readonly name: string;
  readonly description: string;
  readonly parameters: Parameters;
  readonly replay: "safe" | "unsafe";
  readonly execution?: "sequential" | "parallel";
  readonly skippable?: boolean;
  readonly readOnly?: boolean;
  readonly limitsItself?: boolean;
  readonly endsTurn?: boolean;
  run(
    args: Parameters["Type"],
    context: ToolContext,
  ): Effect.Effect<Result, ToolFailed | AskOwner, R>;
};

export const text = (text: string): typeof Content.Type => [{ type: "text", text }];

export const noArguments = AiTool.EmptyParams;

export const makeTool = <
  Parameters extends Arguments,
  R = never,
  Result extends ToolResult = ToolResult,
>(
  tool: Tool<Parameters, R, Result>,
) => tool;
