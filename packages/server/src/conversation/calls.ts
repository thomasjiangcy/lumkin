import { Cause, Duration, Effect, Result } from "effect";

import { decodeArguments, type Tool } from "#tools/tool.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Content, type Event } from "./events.ts";

const toolLasts = Duration.minutes(5);

type Call = Extract<
  Extract<Event, { type: "model-responded" }>["data"]["content"][number],
  { type: "toolCall" }
>;

/**
 * The calls in the latest reply that are still to run, in order. None once anything but tool
 * events follows the reply, such as a new input.
 */
export const callsToRun = (
  events: ReadonlyArray<Event>,
  tools: ReadonlyArray<Tool>,
): ReadonlyArray<Call> => {
  const started = new Set<string>();
  const finished = new Set<string>();

  for (const event of events.toReversed()) {
    switch (event.type) {
      case "tool-started":
        started.add(event.data.toolCallId);
        break;
      case "tool-finished":
        finished.add(event.data.toolCallId);
        break;
      case "model-responded": {
        // Not sent to the model again, so neither are its calls.
        if (event.data.stopReason === "error" || event.data.stopReason === "aborted") {
          return [];
        }

        const toRun: Array<Call> = [];

        for (const part of event.data.content) {
          if (part.type !== "toolCall" || finished.has(part.id)) {
            continue;
          }
          // Running it again could do something twice, so its outcome stays unknown. The calls
          // after it may depend on it, so they don't run either.
          if (
            started.has(part.id) &&
            tools.find(({ name }) => name === part.name)?.replay !== "safe"
          ) {
            break;
          }
          toRun.push(part);
        }

        return toRun;
      }
      default:
        return [];
    }
  }

  return [];
};

const text = (message: string): typeof Content.Type => [{ type: "text", text: message }];

const runTool = (tool: Tool, args: unknown, conversationId: number, callId: string) =>
  tool.run(args, { conversationId, callId }).pipe(
    Effect.timeout(toolLasts),
    Effect.map((content) => ({ content, isError: false })),
    Effect.catchTags({
      ToolFailed: ({ message }) => Effect.succeed({ content: text(message), isError: true }),
      TimeoutError: () =>
        Effect.succeed({
          content: text(`No result within ${Duration.format(toolLasts)}.`),
          isError: true,
        }),
    }),
    // A bug is for us to fix, so its details go to the logs rather than to the model.
    Effect.catchDefect((defect) =>
      Effect.as(Effect.logError("Tool failed", Cause.die(defect)), {
        content: text("The tool failed unexpectedly."),
        isError: true,
      }),
    ),
  );

// Interruption is not caught, so a call stopped partway stays started without a finish.
const runCall = Effect.fnUntraced(function* (claim: Claim, call: Call, tools: ReadonlyArray<Tool>) {
  const finish = (content: typeof Content.Type, isError: boolean) =>
    appendEvent(claim, {
      type: "tool-finished",
      data: { toolCallId: call.id, content, isError },
    });
  const tool = tools.find(({ name }) => name === call.name);

  if (tool === undefined) {
    return yield* finish(text(`There is no tool named ${call.name}.`), true);
  }

  const args = yield* Effect.result(decodeArguments(tool, call.arguments));

  if (Result.isFailure(args)) {
    return yield* finish(text(`The arguments don't fit: ${args.failure.message}`), true);
  }

  yield* appendEvent(claim, {
    type: "tool-started",
    data: { toolCallId: call.id, name: call.name, arguments: call.arguments },
  });

  const { content, isError } = yield* runTool(tool, args.success, claim.conversationId, call.id);

  return yield* finish(content, isError);
});

/** One at a time, in the order the model asked. */
export const runCalls = Effect.fn("conversation.runCalls")(function* (
  claim: Claim,
  calls: ReadonlyArray<Call>,
  tools: ReadonlyArray<Tool>,
) {
  for (const call of calls) {
    yield* runCall(claim, call, tools);
  }
});
