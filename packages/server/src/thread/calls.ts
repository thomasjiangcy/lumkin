import { Cause, Duration, Effect, identity, Result, Schema } from "effect";

import type { Content } from "@lumkin/api/content.ts";
import { isReply } from "@lumkin/api/events.ts";
import { notRun } from "#prompt/texts.ts";
import { spill } from "#tools/outputs/spill.ts";
import { Draining } from "#draining.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { type ContentWithFacts, text } from "#tools/tool.ts";
import { type Asking, openAsk } from "./asks.ts";

export const askedResult =
  "Showed the owner a card asking for this. It stays open until they answer, and their answer comes later as a message, so carry on with anything that doesn't need it. Don't say where the card is.";

export const alreadyAskedResult =
  "A card asking the owner for this is already open. Their answer comes later as a message.";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event } from "./events.ts";

const toolLasts = Duration.minutes(5);

export type Call = Extract<
  Extract<Event, { type: "model-responded" }>["data"]["content"][number],
  { type: "toolCall" }
>;

export const hasReplied = (event: Event | undefined) =>
  event?.type === "model-responded" && isReply(event.data);

const toolNamed = (tools: ReadonlyArray<RegisteredTool>, name: string) =>
  tools.find((tool) => tool.name === name);

export const inParallel = (calls: ReadonlyArray<Call>, tools: ReadonlyArray<RegisteredTool>) =>
  calls.every(({ name }) => toolNamed(tools, name)?.execution === "parallel");

const callsIn = (event: Event | undefined): ReadonlyArray<Call> =>
  event?.type === "model-responded" && event.data.stopReason !== "error"
    ? event.data.content.filter((part) => part.type === "toolCall")
    : [];

const latestCalls = (events: ReadonlyArray<Event>) => {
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
      case "model-responded":
        return { calls: callsIn(event), started, finished };
      default:
        return { calls: [], started, finished };
    }
  }

  return { calls: [], started, finished };
};

const isAccepted = (event: Event | undefined) =>
  event?.type === "model-responded" && event.data.stopReason !== "error";

export const latestReply = (events: ReadonlyArray<Event>) => {
  const at = events.findLastIndex(isAccepted);

  return { calls: callsIn(events[at]), after: events.slice(at + 1), found: at !== -1 };
};

export interface OpenCall {
  readonly id: string;
  readonly started: boolean;
  readonly passedOver: boolean;
}

export const openCalls = (events: ReadonlyArray<Event>): ReadonlyArray<OpenCall> => {
  const open = new Map<string, OpenCall>();

  for (const event of events) {
    switch (event.type) {
      case "model-responded":
        for (const { id } of callsIn(event)) {
          open.set(id, { id, started: false, passedOver: false });
        }
        break;
      case "tool-started": {
        const call = open.get(event.data.toolCallId);

        if (call !== undefined) {
          open.set(call.id, { ...call, started: true });
        }
        break;
      }
      case "tool-finished":
        open.delete(event.data.toolCallId);
        break;
      case "input":
        for (const call of open.values()) {
          open.set(call.id, { ...call, passedOver: true });
        }
        break;
      case "turn-finished":
        open.clear();
        break;
    }
  }

  return [...open.values()];
};

export const callsToRun = (
  events: ReadonlyArray<Event>,
  tools: ReadonlyArray<RegisteredTool>,
): ReadonlyArray<Call> => {
  const { calls, started, finished } = latestCalls(events);
  const parallel = inParallel(calls, tools);
  const toRun: Array<Call> = [];

  for (const call of calls) {
    if (finished.has(call.id)) {
      continue;
    }
    if (started.has(call.id) && toolNamed(tools, call.name)?.replay !== "safe") {
      if (parallel) {
        continue;
      }
      break;
    }
    toRun.push(call);
  }

  return toRun;
};

const decodeArguments = (tool: RegisteredTool, args: unknown) =>
  Schema.decodeUnknownEffect(Schema.toCodecJson(tool.parameters))(args);

type Ran =
  | (ContentWithFacts & { readonly isError: boolean })
  | { readonly asked: Asking; readonly result?: string | undefined };

const failedUnexpectedly: Ran = { content: text("The tool failed unexpectedly."), isError: true };

const runTool = (tool: RegisteredTool, args: unknown, threadId: string, callId: string) =>
  tool.run(args, { threadId, callId }).pipe(
    tool.limitsItself === true ? identity : Effect.timeout(toolLasts),
    Effect.map((result): Ran =>
      "content" in result ? { ...result, isError: false } : { content: result, isError: false },
    ),
    Effect.catchTags({
      ToolFailed: ({ message }) => Effect.succeed<Ran>({ content: text(message), isError: true }),
      AskOwner: ({ asking, result }) => Effect.succeed<Ran>({ asked: asking, result }),
      TimeoutError: () =>
        Effect.succeed<Ran>({
          content: text(`No result within ${Duration.format(toolLasts)}.`),
          isError: true,
        }),
    }),
    Effect.catchDefect((defect) =>
      Effect.as(Effect.logError("Tool failed", Cause.die(defect)), failedUnexpectedly),
    ),
    Effect.flatMap((result) =>
      "asked" in result
        ? Effect.succeed<Ran>(result)
        : Effect.map(spill({ threadId, callId }, result.content), (shown): Ran => ({
            ...result,
            content: shown,
          })),
    ),
    Effect.tap((result) =>
      Effect.annotateCurrentSpan("tool.error", "isError" in result && result.isError),
    ),
    Effect.withSpan("thread.runTool", {
      attributes: {
        "gen_ai.operation.name": "execute_tool",
        "gen_ai.tool.name": tool.name,
        "gen_ai.tool.call.id": callId,
        "gen_ai.conversation.id": threadId,
      },
    }),
  );

const startCall = Effect.fnUntraced(function* (
  claim: Claim,
  call: Call,
  tool: RegisteredTool,
  args: unknown,
) {
  yield* appendEvent(claim, {
    type: "tool-started",
    data: { toolCallId: call.id, name: call.name, arguments: call.arguments },
  });

  const result = yield* runTool(tool, args, claim.threadId, call.id);

  if ("asked" in result) {
    const opened = yield* openAsk(claim.threadId, call.id, result.asked);

    return yield* appendEvent(claim, {
      type: "tool-finished",
      data: {
        toolCallId: call.id,
        content: text(result.result ?? (opened ? askedResult : alreadyAskedResult)),
        isError: false,
        ...(opened ? { asked: true } : {}),
      },
    });
  }

  return yield* appendEvent(claim, {
    type: "tool-finished",
    data: { toolCallId: call.id, ...result },
  });
});

export const runCall = Effect.fnUntraced(function* (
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

  const { mustFinish } = yield* Draining;
  const running = startCall(claim, call, tool, args.success);

  return yield* tool.replay === "safe" ? running : mustFinish(running);
});

export const endCalls = Effect.fnUntraced(function* (
  claim: Claim,
  calls: ReadonlyArray<{ readonly id: string; readonly why: keyof typeof notRun }>,
) {
  yield* Effect.forEach(
    calls,
    ({ id, why }) =>
      appendEvent(claim, {
        type: "tool-finished",
        data: {
          toolCallId: id,
          content: text(notRun[why]),
          isError: true,
          ...(why === "wroteAgain" ? { skipped: true } : {}),
        },
      }),
    { discard: true },
  );
});
