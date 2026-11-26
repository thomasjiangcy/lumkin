import { Data, type Effect, Schema } from "effect";
import { Tool as AiTool, Toolkit } from "effect/ai";

import type { Content } from "#conversation/events.ts";

/** What Lumkin knows about a run, as opposed to the arguments, which the model chose. */
export type ToolContext = {
  readonly conversationId: number;
  /** The same on every run of one call, so it can keep a rerun from doing something twice. */
  readonly callId: string;
};

/** The tool ran and failed in a way the model should hear about. */
export class ToolFailed extends Data.TaggedError("ToolFailed")<{ readonly message: string }> {}

/** Arguments arrive as JSON, so decoding them needs no services. */
type Arguments = Schema.Top & {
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
  // A method, so that a list of tools can hold tools with different arguments.
  run(
    args: Parameters["Type"],
    context: ToolContext,
  ): Effect.Effect<typeof Content.Type, ToolFailed, R>;
};

/** For a tool that takes no arguments. An empty struct isn't described to providers as an object. */
export const noArguments = AiTool.EmptyParams;

/** Infers the arguments' type from `parameters`. */
export const makeTool = <Parameters extends Arguments, R = never>(tool: Tool<Parameters, R>) =>
  tool;

export const decodeArguments = (tool: Tool, args: unknown) =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(tool.parameters))(args);

/** How the tools are described to the provider. Lumkin runs them itself. */
export const toToolkit = (tools: ReadonlyArray<Tool>) =>
  Toolkit.make(
    ...tools.map(({ name, description, parameters }) =>
      AiTool.make(name, { description, parameters }),
    ),
  );
