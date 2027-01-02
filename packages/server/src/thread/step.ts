import { Cause, Clock, Context, DateTime, Duration, Effect, Result, Schema } from "effect";
import { LanguageModel, type Response } from "effect/ai";

import {
  classifyError,
  type Failure,
  LentBy,
  Model,
  toUsage,
  whole,
  PreparePrompt,
} from "#model/model.ts";
import { readSettings } from "#settings.ts";
import { readFile } from "#tools/read-file.ts";
import { type RegisteredTool, ToolRegistry } from "#tools/registry.ts";
import { FileStore } from "#files/store.ts";
import {
  type Call as ToolCall,
  callsToRun,
  endCalls,
  hasReplied,
  latestReply,
  openCalls,
} from "./calls.ts";
import { awaitsReply } from "./awaited.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event, type NewEvent, readUnsummarised } from "./events.ts";
import { compact, prepareSummary, prepareSummaryOf, type Request } from "./compaction.ts";
import { findNotes, startWithPinned } from "./find-notes.ts";
import { instructionsIn } from "./instructions.ts";
import { buildPrompt, inPrompt, toToolkit } from "./prompt.ts";
import { LoadedFiles } from "./loaded-files.ts";
import { refusedReason } from "./refused.ts";
import { Running, startCalls, untilDoneOrTheyWrite, untilTheyWrite } from "./running.ts";
import { type Short, shorter } from "./shorten.ts";
import type { Sections } from "#prompt/sections.ts";
import { tell } from "./tell.ts";
import { setupOf } from "./setups.ts";
import { forkOf } from "./threads.ts";
import { unopenedIn, withoutFiles } from "./unopened.ts";

export const Instructions = Context.Reference<Sections>("lumkin/Instructions", {
  defaultValue: () => instructionsIn("main", false),
});

const callsInARow = 3;
const longestWait = Duration.minutes(1);
const callLasts = Duration.minutes(10);

type Responded = Omit<
  Extract<NewEvent, { type: "model-responded" }>["data"],
  "api" | "provider" | "model" | "setupId"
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
      case "reasoning":
        return [{ type: "thinking", thinking: part.text, ...withData(part.metadata) }];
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

const errorsInARow = (events: ReadonlyArray<Event>) => {
  let count = 0;

  for (const event of events.toReversed()) {
    if (
      event.type !== "model-responded" ||
      event.data.stopReason !== "error" ||
      event.data.error?.reason === refusedReason
    ) {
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

const call = Effect.fnUntraced(function* (
  threadId: string,
  events: ReadonlyArray<Event>,
  request: Request,
  leftOut: ReadonlyArray<string>,
): Effect.fn.Return<Call, never, LanguageModel.LanguageModel | FileStore | LoadedFiles> {
  const { load } = yield* LoadedFiles;
  const prepare = yield* PreparePrompt;
  const result = yield* LanguageModel.streamText({
    prompt: prepare(
      buildPrompt(events, {
        files: yield* load(threadId, inPrompt(events).kept, [...unopenedIn(events), ...leftOut]),
        workspace: request.workspace,
        fork: request.fork,
      }),
    ),
    toolkit: toToolkit(request.tools),
    disableToolCallResolution: true,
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

    const kind = classifyError(error, now);

    return {
      responded: { content: [], usage: noUsage, stopReason: "error" },
      failure: { ...why, ...(kind.kind === "refused" ? { reason: refusedReason } : {}), ...kind },
    };
  }

  const reply = result.success;
  const content = toContent(reply.content);
  const stopReason = stopReasons[reply.finishReason];
  const calls = content.some(({ type }) => type === "toolCall");
  const responded: Responded = {
    content,
    usage: toUsage(reply.usage),
    stopReason: calls && stopReason !== "error" ? "toolUse" : stopReason,
  };

  switch (reply.finishReason) {
    case "content-filter":
      return {
        responded: { ...responded, content: [] },
        failure: {
          message: "Stopped by the provider's content filter.",
          reason: refusedReason,
          kind: "refused",
        },
      };
    case "error":
      return { responded, failure: { message: "The provider reported an error.", kind: "retry" } };
  }
  const isBlank =
    !calls && !content.some((part) => part.type === "text" && part.text.trim() !== "");

  if (stopReason === "length" && !calls) {
    return {
      responded: isBlank ? { ...responded, content: [], stopReason: "error" } : responded,
      failure: { message: "The reply was cut off.", reason: "CutOff", kind: "fail" },
    };
  }
  return isBlank && awaitsReply(events)
    ? {
        responded: { ...responded, content: [], stopReason: "error" },
        failure: { message: "The reply was blank.", reason: "BlankReply", kind: "retry" },
      }
    : { responded, failure: undefined };
});

const mayBeAFile = ({ reason }: Why) =>
  reason === undefined || reason === "InvalidRequestError" || reason === "InvalidUserInputError";

const nextWait = (failure: Failure, errors: number) => {
  if (failure.kind !== "retry" || errors >= callsInARow) {
    return undefined;
  }

  return failure.after ?? Duration.seconds(2 * 4 ** (errors - 1));
};

const turnEnded = (events: ReadonlyArray<Event>, tools: ReadonlyArray<RegisteredTool>) => {
  const ending = new Set(tools.flatMap(({ name, endsTurn }) => (endsTurn === true ? [name] : [])));
  const reply = events.findLast((event) => event.type === "model-responded");
  const calls = new Set(
    reply?.type === "model-responded"
      ? reply.data.content.flatMap((part) =>
          part.type === "toolCall" && ending.has(part.name) ? [part.id] : [],
        )
      : [],
  );

  return events.some(
    (event) =>
      event.type === "tool-finished" && calls.has(event.data.toolCallId) && !event.data.isError,
  );
};

const history = (claim: Claim) => readUnsummarised(claim.threadId);

const hasLateResult = (events: ReadonlyArray<Event>) => {
  const { calls, after } = latestReply(events);

  return after.some(
    (event) =>
      event.type === "tool-finished" && !calls.some(({ id }) => id === event.data.toolCallId),
  );
};

const hasNews = (events: ReadonlyArray<Event>) => {
  const { calls, after } = latestReply(events);
  const open = openCalls(events);

  return (
    hasLateResult(events) ||
    after.some(({ type }) => type !== "tool-started" && type !== "tool-finished") ||
    (calls.length > 0 && !calls.some(({ id }) => open.some((call) => call.id === id)))
  );
};

const endCutOff = Effect.fnUntraced(function* (
  claim: Claim,
  events: ReadonlyArray<Event>,
  waiting: ReadonlyArray<ToolCall>,
) {
  const { calls } = yield* Running;
  const cutOff = openCalls(events).filter(
    ({ id }) => !calls.has(id) && !waiting.some((call) => call.id === id),
  );

  yield* endCalls(
    claim,
    cutOff.map(({ id, started, passedOver }) => ({
      id,
      why: started ? "started" : passedOver ? "wroteAgain" : "unknown",
    })),
  );

  return cutOff.length > 0;
});

const afterReply = Effect.fnUntraced(function* (
  claim: Claim,
  tools: ReadonlyArray<RegisteredTool>,
) {
  const running = yield* Running;
  const events = yield* history(claim);

  if (running.calls.size > 0 && !hasNews(events)) {
    yield* untilDoneOrTheyWrite(claim, latestReply(events).calls);
  }
  const now = yield* history(claim);
  const reply = now.findLast(({ type }) => type === "model-responded");

  return running.calls.size === 0 &&
    !hasLateResult(now) &&
    (hasReplied(reply) || turnEnded(now, tools))
    ? "done"
    : "continue";
});

export const step = Effect.fn("thread.step")(function* (claim: Claim) {
  const { api, provider, model, connection, effort = "" } = yield* Model;
  const lentBy = yield* LentBy;
  const tools = yield* ToolRegistry;
  const running = yield* Running;
  const found = yield* history(claim);
  const waiting = callsToRun(found, tools).filter(({ id }) => !running.calls.has(id));
  const before = (yield* endCutOff(claim, found, waiting)) ? yield* history(claim) : found;

  if (waiting.length > 0) {
    yield* startCalls(claim, waiting, tools);
    return yield* afterReply(claim, tools);
  }
  if (running.calls.size > 0 && !hasNews(before)) {
    return yield* afterReply(claim, tools);
  }

  const instructions = yield* Instructions;
  const { "locale.time_zone": timeZone } = yield* readSettings();
  const setupId = yield* setupOf({ instructions, tools, effort, timeZone });
  const request: Request = {
    tools,
    workspace: tools.some(({ name }) => name === readFile.name),
    fork: yield* forkOf(claim.threadId),
    setupId,
  };
  const told = { sections: instructions, tools, timeZone };
  let latest = yield* tell(claim, before, told);
  let compacted = yield* compact(claim, latest, request);
  let left: ReadonlyArray<Short> | undefined;
  let without: ReadonlyArray<ReadonlyArray<string>> | undefined;

  if (compacted) {
    latest = yield* history(claim);
  }
  for (;;) {
    const short = left?.[0];
    const events =
      short?.events ??
      (yield* findNotes(claim, yield* startWithPinned(claim, yield* tell(claim, latest, told))));
    const leftOut = without?.[0] ?? [];
    const stillRunning = openCalls(events).map(({ id }) => id);
    const answered = yield* Effect.raceFirst(
      call(claim.threadId, events, request, leftOut),
      Effect.as(untilTheyWrite(claim.threadId), undefined),
    );

    if (answered === undefined) {
      return "continue";
    }
    const { responded, failure } = answered;
    const errors = errorsInARow(short === undefined ? events : latest);
    const wait = failure === undefined ? undefined : nextWait(failure, errors + 1);
    const tooLong = wait !== undefined && Duration.isGreaterThan(wait, longestWait);
    const now = yield* Clock.currentTimeMillis;
    const error =
      failure === undefined
        ? {}
        : {
            error: {
              message: failure.message,
              ...(failure.reason === undefined ? {} : { reason: failure.reason }),
              provider: connection,
              ...(tooLong
                ? { resetAt: Math.round(now + Duration.toMillis(wait)) }
                : failure.resetAt === undefined
                  ? {}
                  : { resetAt: failure.resetAt }),
            },
          };

    if (short !== undefined && failure === undefined) {
      const shortened = yield* appendEvent(claim, { type: "compacted", data: short.data });

      yield* startWithPinned(claim, yield* tell(claim, [...latest, shortened], told));
      if (short.data.recent?.length) {
        yield* prepareSummaryOf(claim.threadId, latest, { after: shortened.id, ...short }, request);
      }
    }

    const replied = yield* appendEvent(claim, {
      type: "model-responded",
      data: {
        api,
        provider,
        model,
        setupId,
        ...responded,
        ...error,
        ...(failure === undefined && leftOut.length > 0 ? { unopened: leftOut } : {}),
        ...(stillRunning.length > 0 ? { stillRunning } : {}),
        ...(lentBy === undefined ? {} : { lentBy }),
      },
    });

    if (failure === undefined) {
      yield* prepareSummary(claim.threadId, [...events, replied], request);

      if (hasReplied(replied) && stillRunning.length === 0) {
        return "done";
      }
      yield* startCalls(claim, callsToRun([...events, replied], tools), tools);

      return yield* afterReply(claim, tools);
    }
    if (failure.kind === "overflow" && !compacted && short === undefined) {
      compacted = yield* compact(claim, yield* history(claim), request, true);

      if (compacted) {
        latest = yield* history(claim);
        continue;
      }
    }
    if (failure.kind === "refused") {
      latest = yield* history(claim);
      left = left?.slice(1) ?? (yield* shorter(latest));

      if (left.length > 0) {
        continue;
      }
    }
    if (wait === undefined && failure.kind !== "refused" && mayBeAFile(failure)) {
      latest = yield* history(claim);
      without = without?.slice(1) ?? withoutFiles(inPrompt(events).kept);

      if (without.length > 0) {
        continue;
      }
    }
    if (wait === undefined || tooLong) {
      return "failed";
    }

    yield* Effect.sleep(wait);
    latest = yield* history(claim);
  }
});
