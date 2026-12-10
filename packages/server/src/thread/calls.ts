import { Cause, Duration, Effect, Result, Schema } from "effect";

import type { ModelProvider } from "@lumkin/api";
import type { Content } from "@lumkin/api/content.ts";
import { spill } from "#tools/outputs/spill.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { text } from "#tools/tool.ts";
import { type Capability, openAsk } from "./asks.ts";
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

type Ran =
  | { readonly content: typeof Content.Type; readonly isError: boolean }
  | { readonly asked: Capability; readonly switchTo?: typeof ModelProvider.Type };

const failedUnexpectedly: Ran = { content: text("The tool failed unexpectedly."), isError: true };

// What it was asked and what it returned stay out of telemetry, since they can be private.
const runTool = (tool: RegisteredTool, args: unknown, threadId: number, callId: string) =>
  tool.run(args, { threadId, callId }).pipe(
    Effect.timeout(toolLasts),
    Effect.map((content): Ran => ({ content, isError: false })),
    Effect.catchTags({
      ToolFailed: ({ message }) => Effect.succeed<Ran>({ content: text(message), isError: true }),
      NotConnected: ({ capability, switchTo }) =>
        Effect.succeed<Ran>({ asked: capability, ...(switchTo === undefined ? {} : { switchTo }) }),
      TimeoutError: () =>
        Effect.succeed<Ran>({
          content: text(`No result within ${Duration.format(toolLasts)}.`),
          isError: true,
        }),
    }),
    // A bug is for us to fix, so its details go to the logs rather than to the model.
    Effect.catchDefect((defect) =>
      Effect.as(Effect.logError("Tool failed", Cause.die(defect)), failedUnexpectedly),
    ),
    Effect.flatMap((result) =>
      "asked" in result
        ? Effect.succeed<Ran>(result)
        : Effect.map(spill({ threadId, callId }, result.content), (shown): Ran => ({
            content: shown,
            isError: result.isError,
          })),
    ),
    Effect.tap((result) =>
      Effect.annotateCurrentSpan("tool.error", "isError" in result && result.isError),
    ),
    Effect.withSpan("thread.runTool", {
      attributes: {
        "tool.name": tool.name,
        "thread.id": threadId,
        "tool.call_id": callId,
      },
    }),
  );

/**
 * Returns whether the owner was asked to connect something for it. Then it stays started without a
 * finish, like a call stopped partway, until the owner answers. Interruption is not caught.
 */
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
    yield* finish(text(`There is no tool named ${call.name}.`), true);
    return false;
  }

  const args = yield* Effect.result(decodeArguments(tool, call.arguments));

  if (Result.isFailure(args)) {
    yield* finish(text(`The arguments don't fit: ${args.failure.message}`), true);
    return false;
  }

  yield* appendEvent(claim, {
    type: "tool-started",
    data: { toolCallId: call.id, name: call.name, arguments: call.arguments },
  });

  const result = yield* runTool(tool, args.success, claim.threadId, call.id);

  if ("asked" in result) {
    yield* openAsk(claim.threadId, call.id, result.asked, result.switchTo);
    return true;
  }

  yield* finish(result.content, result.isError);
  return false;
});

/**
 * All at once if they can run in parallel, otherwise one at a time in the order the model asked,
 * stopping at one the owner was asked about. Returns whether the owner was asked about any.
 */
export const runCalls = Effect.fn("thread.runCalls")(function* (
  claim: Claim,
  calls: ReadonlyArray<Call>,
  tools: ReadonlyArray<RegisteredTool>,
) {
  if (inParallel(calls, tools)) {
    const asked = yield* Effect.forEach(calls, (call) => runCall(claim, call, tools), {
      concurrency: "unbounded",
    });

    return asked.some(Boolean);
  }

  for (const call of calls) {
    if (yield* runCall(claim, call, tools)) {
      return true;
    }
  }

  return false;
});
