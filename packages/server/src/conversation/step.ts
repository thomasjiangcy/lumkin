import { Clock, Duration, Effect, Result } from "effect";
import { LanguageModel, type Response } from "effect/ai";

import { classifyError, type Failure, Model } from "#model/model.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event, type NewEvent, readEvents } from "./events.ts";
import { buildPrompt } from "./prompt.ts";

// A placeholder until there is more to say.
const instructions = `# About you

You are Lumkin, a personal assistant for one person. Keep replies short and plain.`;

const callsInARow = 3;
// Beyond this, waiting would hold up everything else in the conversation, new inputs included.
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

const toContent = (parts: ReadonlyArray<Response.AllParts<{}>>): Responded["content"] =>
  parts.flatMap((part): Responded["content"] => {
    switch (part.type) {
      case "text":
        return [{ type: "text", text: part.text, ...withData(part.metadata) }];
      // Kept even when empty, since its provider data may be all the provider sends back.
      case "reasoning":
        return [{ type: "thinking", thinking: part.text, ...withData(part.metadata) }];
      // Nothing offers tools yet, so there are no tool calls to keep.
      default:
        return [];
    }
  });

const toUsage = ({ inputTokens, outputTokens }: Response.Usage): Responded["usage"] => ({
  input: inputTokens.uncached ?? 0,
  output: outputTokens.total ?? 0,
  cacheRead: inputTokens.cacheRead ?? 0,
  cacheWrite: inputTokens.cacheWrite ?? 0,
  ...(outputTokens.reasoning === undefined ? {} : { reasoning: outputTokens.reasoning }),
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

type Call = {
  readonly responded: Responded;
  readonly failure: (Failure & { readonly message: string }) | undefined;
};

// A reply can also fail, as when a content filter stops it.
const call = Effect.fnUntraced(function* (
  events: ReadonlyArray<Event>,
): Effect.fn.Return<Call, never, LanguageModel.LanguageModel> {
  const result = yield* LanguageModel.generateText({
    prompt: buildPrompt(events, instructions),
  }).pipe(Effect.timeout(callLasts), Effect.result);

  if (Result.isFailure(result)) {
    const now = yield* Clock.currentTimeMillis;
    const message = result.failure.message || `No reply within ${Duration.format(callLasts)}.`;

    return {
      responded: { content: [], usage: noUsage, stopReason: "error" },
      failure: { message, ...classifyError(result.failure, now) },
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
        failure: { message: "Stopped by the provider's content filter.", kind: "fail" },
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

/** Calls the model and records its reply. Retries a failed call a few times before giving up. */
export const step = Effect.fn("conversation.step")(function* (claim: Claim) {
  const { api, provider, model } = yield* Model;

  for (;;) {
    const events = yield* readEvents(claim.conversationId);
    const { responded, failure } = yield* call(events);
    const wait = failure === undefined ? undefined : nextWait(failure, errorsInARow(events) + 1);
    const tooLong = wait !== undefined && Duration.isGreaterThan(wait, longestWait);
    const error =
      failure === undefined
        ? {}
        : {
            error: {
              message: tooLong
                ? `${failure.message} The provider asked to wait ${Duration.format(wait)}, which is too long.`
                : failure.message,
              retryable: failure.kind === "retry",
            },
          };

    yield* appendEvent(claim, {
      type: "model-responded",
      data: { api, provider, model, ...responded, ...error },
    });

    if (failure === undefined) {
      // Each tool call needs its result before the model is called again.
      return responded.content.some(({ type }) => type === "toolCall") ? "continue" : "done";
    }
    if (wait === undefined || tooLong) {
      return "failed";
    }

    yield* Effect.sleep(wait);
  }
});
