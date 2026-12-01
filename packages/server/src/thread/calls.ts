import { Cause, Duration, Effect, Result, Schema } from "effect";

import type { Content } from "@lumkin/api/content.ts";
import { spill } from "#tools/outputs/spill.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { text } from "#tools/tool.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event } from "./events.ts";

const toolLasts = Duration.minutes(5);

type Call = Extract<
  Extract<Event, { type: "model-responded" }>["data"]["content"][number],
  { type: "toolCall" }
>;

const toolNamed = (tools: ReadonlyArray<RegisteredTool>, name: string) =>
  tools.find((tool) => tool.name === name);

// As in pi: one call that can't run alongside the others makes them all run in order.
const inParallel = (calls: ReadonlyArray<Call>, tools: ReadonlyArray<RegisteredTool>) =>
  calls.every(({ name }) => toolNamed(tools, name)?.execution === "parallel");

/**
 * The calls in the latest reply that are still to run, in order. None once anything but tool
 * events follows the reply, such as a new input.
 */
export const callsToRun = (
  events: ReadonlyArray<Event>,
  tools: ReadonlyArray<RegisteredTool>,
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

        const calls = event.data.content.filter((part) => part.type === "toolCall");
        const parallel = inParallel(calls, tools);
        const toRun: Array<Call> = [];

        for (const call of calls) {
          if (finished.has(call.id)) {
            continue;
          }
          // Running it again could do something twice, so its outcome stays unknown.
          if (started.has(call.id) && toolNamed(tools, call.name)?.replay !== "safe") {
            // Calls in order may depend on it, so the ones after it don't run either.
            if (parallel) {
              continue;
            }
            break;
          }
          toRun.push(call);
        }

        return toRun;
      }
      default:
        return [];
    }
  }

  return [];
};

/** The calls in the latest reply that started and haven't finished. */
export const unfinishedCalls = (events: ReadonlyArray<Event>): ReadonlyArray<string> => {
  const finished = new Set<string>();
  const unfinished: Array<string> = [];

  for (const event of events.toReversed()) {
    switch (event.type) {
      case "tool-finished":
        finished.add(event.data.toolCallId);
        break;
      case "tool-started":
        if (!finished.has(event.data.toolCallId)) {
          unfinished.unshift(event.data.toolCallId);
        }
        break;
      default:
        return unfinished;
    }
  }

  return unfinished;
};

const decodeArguments = (tool: RegisteredTool, args: unknown) =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(tool.parameters))(args);

// What it was asked and what it returned stay out of telemetry, since they can be private.
const runTool = (tool: RegisteredTool, args: unknown, threadId: number, callId: string) =>
  tool.run(args, { threadId, callId }).pipe(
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
    Effect.flatMap(({ content, isError }) =>
      Effect.map(spill({ threadId, callId }, content), (shown) => ({
        content: shown,
        isError,
      })),
    ),
    Effect.tap(({ isError }) => Effect.annotateCurrentSpan("tool.error", isError)),
    Effect.withSpan("thread.runTool", {
      attributes: {
        "tool.name": tool.name,
        "thread.id": threadId,
        "tool.call_id": callId,
      },
    }),
  );

// Interruption is not caught, so a call stopped partway stays started without a finish.
const runCall = Effect.fnUntraced(function* (
  claim: Claim,
  call: Call,
  tools: ReadonlyArray<RegisteredTool>,
) {
  const finish = (content: typeof Content.Type, isError: boolean) =>
    appendEvent(claim, {
      type: "tool-finished",
      data: { toolCallId: call.id, content, isError },
    });
  const tool = toolNamed(tools, call.name);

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

  const { content, isError } = yield* runTool(tool, args.success, claim.threadId, call.id);

  return yield* finish(content, isError);
});

/** All at once if they can run in parallel, otherwise one at a time in the order the model asked. */
export const runCalls = Effect.fn("thread.runCalls")(function* (
  claim: Claim,
  calls: ReadonlyArray<Call>,
  tools: ReadonlyArray<RegisteredTool>,
) {
  yield* Effect.forEach(calls, (call) => runCall(claim, call, tools), {
    concurrency: inParallel(calls, tools) ? "unbounded" : 1,
    discard: true,
  });
});
