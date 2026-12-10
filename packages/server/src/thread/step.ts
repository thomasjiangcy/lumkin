import { Cause, Clock, Context, DateTime, Duration, Effect, Result, Schema } from "effect";
import { LanguageModel, type Response } from "effect/ai";

import { classifyError, type Failure, Model, toUsage, whole } from "#model/model.ts";
import { readFile } from "#tools/read-file.ts";
import { replyInThread } from "#tools/reply-in-thread.ts";
import { ToolRegistry } from "#tools/registry.ts";
import { FileStore } from "#files/store.ts";
import { callsToRun, runCalls } from "./calls.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event, type NewEvent, readHistory } from "./events.ts";
import { compact, prepareSummary, type Request } from "./compaction.ts";
import { buildPrompt, inPrompt, toToolkit } from "./prompt.ts";
import { loadFiles } from "./attachments.ts";
import { forkOf } from "./threads.ts";

// A placeholder until there is more to say.
export const instructions = `# About you

You are Lumkin, a personal assistant for one person. Keep replies short and plain.

# Messages

Each of the owner's messages comes between <message id="…"> tags, which Lumkin adds so that you can name a message. Never write them yourself.

# Threads

You talk with the owner in main, unless a note says you're in a thread. A thread forks from one of the owner's messages and keeps its own history, so its topic doesn't crowd main and the owner can come back to it.

In main, use reply_in_thread to answer a message that starts a topic of its own. Answer in main when the message carries on the conversation there or is quick to answer. When unsure, answer in main.

When you hand a message to a thread, write nothing about it in main.`;

/** What the model is told before the thread, with whatever is connected now. */
export const Instructions = Context.Reference<string>("lumkin/Instructions", {
  defaultValue: () => instructions,
});

const callsInARow = 3;
// Beyond this, waiting would hold up everything else in the thread, new inputs included.
const longestWait = Duration.minutes(1);
const callLasts = Duration.minutes(10);

type Responded = Omit<
  Extract<NewEvent, { type: "model-responded" }>["data"],
  "api" | "provider" | "model"
>;
type StopReason = Responded["stopReason"];

const stopReasons: Record<Response.FinishReason, StopReason> = {
  stop: "stop",
  length: "length",
  "tool-calls": "toolUse",
  "content-filter": "error",
  error: "error",
  pause: "stop",
  other: "stop",
  unknown: "stop",
};

const noUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const withData = (metadata: Response.ProviderMetadata) =>
  Object.keys(metadata).length === 0 ? {} : { providerData: metadata };

const isJson = Schema.is(Schema.Json);

const toContent = (parts: ReadonlyArray<Response.AllParts<any>>): Responded["content"] =>
  parts.flatMap((part): Responded["content"] => {
    switch (part.type) {
      case "text":
        return [{ type: "text", text: part.text, ...withData(part.metadata) }];
      // Kept even when empty, since its provider data may be all the provider sends back.
      case "reasoning":
        return [{ type: "thinking", thinking: part.text, ...withData(part.metadata) }];
      // Arguments are kept as the model sent them, and checked only when the call runs.
      case "tool-call":
        return [
          {
            type: "toolCall",
            id: part.id,
            name: part.name,
            arguments: isJson(part.params) ? part.params : null,
            ...withData(part.metadata),
          },
        ];
      default:
        return [];
    }
  });

/** Failed calls at the end of the log. Anything else, such as a new input, starts the count again. */
const errorsInARow = (events: ReadonlyArray<Event>) => {
  let count = 0;

  for (const event of events.toReversed()) {
    if (event.type !== "model-responded" || event.data.stopReason !== "error") {
      break;
    }
    count++;
  }

  return count;
};

type Why = {
  readonly message: string;
  readonly reason?: string;
  readonly resetAt?: number;
};

type Call = {
  readonly responded: Responded;
  readonly failure: (Failure & Why) | undefined;
};

// A reply can also fail, as when a content filter stops it.
const call = Effect.fnUntraced(function* (
  events: ReadonlyArray<Event>,
  request: Request,
): Effect.fn.Return<Call, never, LanguageModel.LanguageModel | FileStore> {
  const result = yield* LanguageModel.streamText({
    prompt: buildPrompt(events, request.instructions, {
      files: yield* loadFiles(inPrompt(events).kept),
      workspace: request.workspace,
      fork: request.fork,
    }),
    toolkit: toToolkit(request.tools),
    // Lumkin runs the calls itself, after recording them.
    disableToolCallResolution: true,
    // Calls to unknown tools and bad arguments come back as they are, to be answered as errors.
    toolCallValidation: "deferred",
  }).pipe(whole, Effect.timeout(callLasts), Effect.result);

  if (Result.isFailure(result)) {
    const now = yield* Clock.currentTimeMillis;
    const error = result.failure;
    const why: Why = Cause.isTimeoutError(error)
      ? { message: `No reply within ${Duration.format(callLasts)}.`, reason: "TimeoutError" }
      : {
          message: error.reason.message,
          reason: error.reason._tag,
          ...(error.reason._tag === "QuotaExhaustedError" && error.reason.resetAt !== undefined
            ? { resetAt: DateTime.toEpochMillis(error.reason.resetAt) }
            : {}),
        };

    return {
      responded: { content: [], usage: noUsage, stopReason: "error" },
      failure: { ...why, ...classifyError(error, now) },
    };
  }

  const reply = result.success;
  const responded: Responded = {
    content: toContent(reply.content),
    usage: toUsage(reply.usage),
    stopReason: stopReasons[reply.finishReason],
  };

  switch (reply.finishReason) {
    case "content-filter":
      return {
        responded,
        failure: {
          message: "Stopped by the provider's content filter.",
          reason: "ContentPolicyError",
          kind: "fail",
        },
      };
    case "error":
      return { responded, failure: { message: "The provider reported an error.", kind: "retry" } };
    default:
      return { responded, failure: undefined };
  }
});

/** When to call again, or nothing if the turn has failed. */
const nextWait = (failure: Failure, errors: number) => {
  if (failure.kind !== "retry" || errors >= callsInARow) {
    return undefined;
  }

  // 2 seconds, then 8.
  return failure.after ?? Duration.seconds(2 * 4 ** (errors - 1));
};

/** A message of the reply was handed to a thread, which answers it there, so the turn is done. */
const handedOff = (events: ReadonlyArray<Event>) => {
  const reply = events.findLast((event) => event.type === "model-responded");
  const calls = new Set(
    reply?.type === "model-responded"
      ? reply.data.content.flatMap((part) =>
          part.type === "toolCall" && part.name === replyInThread.name ? [part.id] : [],
        )
      : [],
  );

  return events.some(
    (event) =>
      event.type === "tool-finished" && calls.has(event.data.toolCallId) && !event.data.isError,
  );
};

// Every prompt, and every compaction, is built from what the model is told has happened.
const history = (claim: Claim) => readHistory(claim.threadId);

/**
 * Runs the tool calls still waiting, or else calls the model and records its reply. A call that
 * needs the owner to connect something leaves the turn waiting for them. Before the
 * call, takes in a summary made in the background, or compacts the thread if it has grown far too
 * long, or once if the provider finds it too long. After a reply, starts a summary in the
 * background once the thread has grown long. Retries a failed call a few times before giving up.
 */
export const step = Effect.fn("thread.step")(function* (claim: Claim) {
  const { api, provider, model } = yield* Model;
  const tools = yield* ToolRegistry;
  const waiting = callsToRun(yield* history(claim), tools);

  if (waiting.length > 0) {
    // The turn waits for the owner's answer, with no worker on it.
    if (yield* runCalls(claim, waiting, tools)) {
      return "waiting";
    }
    return handedOff(yield* history(claim)) ? "done" : "continue";
  }

  const request: Request = {
    instructions: yield* Instructions,
    tools,
    workspace: tools.some(({ name }) => name === readFile.name),
    fork: yield* forkOf(claim.threadId),
  };
  // Compacting again in the same step wouldn't make the prompt any shorter.
  let compacted = yield* compact(claim, yield* history(claim), request);

  for (;;) {
    const events = yield* history(claim);
    const { responded, failure } = yield* call(events, request);
    const wait = failure === undefined ? undefined : nextWait(failure, errorsInARow(events) + 1);
    const tooLong = wait !== undefined && Duration.isGreaterThan(wait, longestWait);
    const now = yield* Clock.currentTimeMillis;
    const error =
      failure === undefined
        ? {}
        : {
            error: {
              message: tooLong
                ? `${failure.message} The provider asked to wait ${Duration.format(wait)}, which is too long.`
                : failure.message,
              retryable: failure.kind === "retry",
              ...(failure.reason === undefined ? {} : { reason: failure.reason }),
              ...(tooLong
                ? { resetAt: Math.round(now + Duration.toMillis(wait)) }
                : failure.resetAt === undefined
                  ? {}
                  : { resetAt: failure.resetAt }),
            },
          };

    const replied = yield* appendEvent(claim, {
      type: "model-responded",
      data: { api, provider, model, ...responded, ...error },
    });

    if (failure === undefined) {
      yield* prepareSummary(claim.threadId, [...events, replied], request);

      const now = callsToRun([...events, replied], tools).filter(
        (call) => tools.find(({ name }) => name === call.name)?.skippable === false,
      );

      if (now.length > 0) {
        if (yield* runCalls(claim, now, tools)) {
          return "waiting";
        }

        const after = yield* history(claim);

        return callsToRun(after, tools).length === 0 && handedOff(after) ? "done" : "continue";
      }

      // Each tool call needs its result before the model is called again.
      return responded.content.some(({ type }) => type === "toolCall") ? "continue" : "done";
    }
    if (failure.kind === "overflow" && !compacted) {
      compacted = yield* compact(claim, yield* history(claim), request, true);

      if (compacted) {
        continue;
      }
    }
    if (wait === undefined || tooLong) {
      return "failed";
    }

    yield* Effect.sleep(wait);
  }
});
