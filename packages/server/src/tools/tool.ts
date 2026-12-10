import { Data, type Effect, type Schema } from "effect";
import { Tool as AiTool } from "effect/ai";

import type { ModelProvider } from "@lumkin/api";
import type { Content } from "@lumkin/api/content.ts";
import type { Capability } from "#thread/asks.ts";

/** What Lumkin knows about a run, as opposed to the arguments, which the model chose. */
export type ToolContext = {
  readonly threadId: number;
  /** The same on every run of one call, so it can keep a rerun from doing something twice. */
  readonly callId: string;
};

/** The tool ran and failed in a way the model should hear about. */
export class ToolFailed extends Data.TaggedError("ToolFailed")<{ readonly message: string }> {}

/**
 * The tool can't run until the owner connects `capability`, so the owner is asked: for a model, to
 * switch to one connected already, if `switchTo` is given.
 */
export class NotConnected extends Data.TaggedError("NotConnected")<{
  readonly capability: Capability;
  readonly switchTo?: typeof ModelProvider.Type;
}> {}

/** Arguments arrive as JSON, so decoding them needs no services. */
export type Arguments = Schema.Top & {
  readonly DecodingServices: never;
  readonly EncodingServices: never;
};

export type Tool<Parameters extends Arguments = Arguments, R = never> = {
  /** Letters, digits, `_` and `-`, as providers require. */
  readonly name: string;
  readonly description: string;
  /** A struct, since providers take an object of arguments. */
  readonly parameters: Parameters;
  /** Whether running it again does no harm, as when the server stopped while it ran. */
  readonly replay: "safe" | "unsafe";
  /**
   * "parallel" if it can run alongside other calls, as a read with no side effects can. One
   * "sequential" call in a reply makes all its calls run one at a time. Default "sequential".
   */
  readonly execution?: "sequential" | "parallel";
  /**
   * false if a message the owner sends while the model replies mustn't skip it. It then runs as
   * soon as the reply is in, before the message is taken in. Only for quick calls that never ask
   * the owner anything. Default true.
   */
  readonly skippable?: boolean;
  // A method, so that a list of tools can hold tools with different arguments.
  run(
    args: Parameters["Type"],
    context: ToolContext,
  ): Effect.Effect<typeof Content.Type, ToolFailed | NotConnected, R>;
};

export const text = (text: string): typeof Content.Type => [{ type: "text", text }];

/** For a tool that takes no arguments. An empty struct isn't described to providers as an object. */
export const noArguments = AiTool.EmptyParams;

/** Infers the arguments' type from `parameters`. */
export const makeTool = <Parameters extends Arguments, R = never>(tool: Tool<Parameters, R>) =>
  tool;
