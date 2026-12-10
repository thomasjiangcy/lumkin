import { Config, Duration, Effect, Result, Schema } from "effect";
import { LanguageModel } from "effect/ai";

import { Model, toUsage, whole } from "#model/model.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event } from "./events.ts";
import { buildPrompt, type Fork, inPrompt, toToolkit } from "./prompt.ts";
import { loadFiles } from "./attachments.ts";
import { type Summary, Summaries } from "./summaries.ts";

/**
 * At what share of the context window, in percent, a summary starts in the background, after a
 * reply. `LUMKIN_COMPACT_AT` sets it.
 */
const compactAt = Config.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  "LUMKIN_COMPACT_AT",
).pipe(Config.withDefault(80));

/**
 * At what share, in percent, the thread is compacted before the next call, while the owner waits,
 * if no summary is ready by then. Never below `LUMKIN_COMPACT_AT`.
 */
const mustCompactAt = 95;

/** How much of the latest is kept as it was, in tokens, at most. */
const keepAtMost = 20_000;

const summaryLasts = Duration.minutes(10);

const sections = `Use these sections, leaving out any that would be empty:

## About the owner
- Facts and preferences they've shared: people, places, routines, likes and dislikes.

## Open requests
- What they asked for that isn't done or answered yet, and anything you said you'd do. Keep their exact words.

## Decisions
- What was decided, and why.

## Done
- What was done, briefly, and where its results are, such as files, notes or links.

## Details to keep
- Exact names, dates, times, amounts, addresses, links, file paths and commands that may be needed again.

Rules:
- Write short bullets, not paragraphs.
- Keep only what the owner said and what was done. Leave out your instructions and tools, which you'll be given again.
- Where two things disagree, keep the newer.
- Don't mention this summary, or that the thread was shortened.
- Don't call tools. Reply with the summary only.`;

/** Asked when nothing has been summarised before. */
export const firstAsk = `Summarise the thread above, so that it can go on without it. Only your summary and the latest messages will be kept, so anything you leave out is forgotten.

${sections}`;

/** Asked when the thread above starts with an earlier summary. */
export const updateAsk = `Update the summary at the start of the thread above with everything after it, into one summary. Only your summary and the latest messages will be kept, so anything you leave out is forgotten. Keep what the earlier summary says, unless something newer replaces it or it's done and no longer matters. Move requests that are now done from Open requests to Done.

${sections}`;

// About four characters to a token. Keys and quotes in the JSON make it a little high, which errs
// on the side of compacting early.
const estimate = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);

const sum = (sizes: ReadonlyArray<number>) => sizes.reduce((total, size) => total + size, 0);

/**
 * Roughly how many tokens the next prompt will have: as many as the last reply's prompt had, as
 * the provider counted them, and an estimate of what came after. A reply from before the latest
 * compaction counted what has since been summarised, so it isn't used.
 */
export const promptSize = (events: ReadonlyArray<Event>) => {
  const latest = events.findLast((event) => event.type === "compacted");
  const { summary, kept } = inPrompt(events);
  const last = kept.findLastIndex(
    (event) =>
      event.type === "model-responded" &&
      event.data.stopReason !== "error" &&
      event.data.stopReason !== "aborted" &&
      event.id > (latest?.id ?? 0),
  );
  const measured = kept[last];

  if (measured?.type !== "model-responded") {
    return (
      (summary === undefined ? 0 : estimate(summary)) + sum(kept.map(({ data }) => estimate(data)))
    );
  }

  const { input, cacheRead, cacheWrite, output } = measured.data.usage;

  return (
    input +
    cacheRead +
    cacheWrite +
    output +
    sum(kept.slice(last + 1).map(({ data }) => estimate(data)))
  );
};

/**
 * The id of the last event to summarise, keeping at least `keep` tokens of the latest as it was.
 * What's kept starts with a message or a reply, so a tool call is never kept without its result,
 * or its result without the call. Nothing, if there's no such place.
 */
export const cutPoint = (events: ReadonlyArray<Event>, keep: number) => {
  const { kept } = inPrompt(events);
  let size = 0;
  let latest: number | undefined;

  for (let index = kept.length - 1; index >= 1; index--) {
    const event = kept[index];

    if (event === undefined) {
      continue;
    }

    size += estimate(event.data);

    // A failed reply isn't sent to the model, so it can't start what's kept.
    const starts =
      event.type === "input" ||
      (event.type === "model-responded" &&
        event.data.stopReason !== "error" &&
        event.data.stopReason !== "aborted");

    if (starts) {
      latest ??= index;

      if (size >= keep) {
        return kept[index - 1]?.id;
      }
    }
  }

  // All of it is under `keep`, so only the latest message or reply is kept.
  return latest === undefined ? undefined : kept[latest - 1]?.id;
};

/** What a summary is asked with: the same as each call to the model, so the provider's cache is used. */
export interface Request {
  readonly instructions: string;
  readonly tools: ReadonlyArray<RegisteredTool>;
  /** The thread has a workspace with its files copied in, and the model can read them there. */
  readonly workspace: boolean;
  readonly fork: Fork | undefined;
}

// How much of the latest to keep as it was.
const keepFor = (contextWindow: number | undefined) =>
  Math.min(keepAtMost, Math.floor((contextWindow ?? Infinity) / 10));

/** Whether the next prompt has reached `percent` of the context window. Never, if it's unknown. */
const reached = (
  events: ReadonlyArray<Event>,
  contextWindow: number | undefined,
  percent: number,
) => contextWindow !== undefined && promptSize(events) >= (contextWindow * percent) / 100;

/**
 * Summarises the thread up to `upTo`, with the earlier summary, if there is one. Nothing, if it
 * fails or comes back cut short, since then it would leave things out without saying so.
 */
const summarise = Effect.fn("thread.summarise")(function* (
  events: ReadonlyArray<Event>,
  upTo: number,
  request: Request,
) {
  const { provider, model } = yield* Model;
  const covered = events.filter((event) => event.id <= upTo || event.type === "compacted");
  const after = covered.findLast((event) => event.type === "compacted")?.id;
  const result = yield* LanguageModel.streamText({
    prompt: buildPrompt(covered, request.instructions, {
      ask: after === undefined ? firstAsk : updateAsk,
      fork: request.fork,
      files: yield* loadFiles(inPrompt(covered).kept),
      workspace: request.workspace,
    }),
    toolkit: toToolkit(request.tools),
    toolChoice: "none",
    disableToolCallResolution: true,
  }).pipe(whole, Effect.timeout(summaryLasts), Effect.result);

  yield* Effect.annotateCurrentSpan({ "compaction.events": covered.length });

  if (Result.isFailure(result)) {
    yield* Effect.logWarning("Couldn't summarise the thread", result.failure);

    return undefined;
  }

  const reply = result.success;
  const summary = reply.text.trim();

  if (summary === "" || reply.finishReason !== "stop") {
    yield* Effect.logWarning(`The summary ended with "${reply.finishReason}"`);

    return undefined;
  }

  return {
    data: { upTo, summary, provider, model, usage: toUsage(reply.usage) },
    after,
  } satisfies Summary;
});

const record = Effect.fnUntraced(function* (
  claim: Claim,
  events: ReadonlyArray<Event>,
  { data }: Summary,
) {
  const compacted = yield* appendEvent(claim, { type: "compacted", data });

  yield* Effect.annotateCurrentSpan({
    "compaction.tokens_before": promptSize(events),
    "compaction.tokens_after": promptSize([...events, compacted]),
  });
});

/**
 * After a reply: once the prompt has reached `LUMKIN_COMPACT_AT`, starts a summary in the
 * background, while the turn goes on. The provider has just cached the same start.
 */
export const prepareSummary = Effect.fn("thread.prepareSummary")(function* (
  threadId: number,
  events: ReadonlyArray<Event>,
  request: Request,
) {
  const { contextWindow } = yield* Model;

  if (!reached(events, contextWindow, yield* compactAt)) {
    return;
  }

  const upTo = cutPoint(events, keepFor(contextWindow));

  if (upTo !== undefined) {
    const { prepare } = yield* Summaries;

    yield* prepare(threadId, summarise(events, upTo, request));
  }
});

/**
 * Before a call to the model, where the log can take a `compacted` event, since no tool call is
 * open: takes in a summary made in the background, if one is ready. Otherwise, compacts now if the
 * prompt has reached 95%, or at once if `force`d, as when the provider found it too
 * long. Returns whether the thread was compacted. One that couldn't be is left for next time.
 */
export const compact = Effect.fn("thread.compact")(function* (
  claim: Claim,
  events: ReadonlyArray<Event>,
  request: Request,
  force = false,
) {
  const { contextWindow } = yield* Model;
  const { take } = yield* Summaries;
  const ready = yield* take(claim.threadId);
  const latest = events.findLast((event) => event.type === "compacted")?.id;

  // Made from what the latest compaction left, so it covers everything before it too.
  if (ready !== undefined && ready.after === latest) {
    yield* Effect.annotateCurrentSpan({ "compaction.ready": true });
    yield* record(claim, events, ready);

    return true;
  }

  if (!force && !reached(events, contextWindow, Math.max(mustCompactAt, yield* compactAt))) {
    return false;
  }

  yield* Effect.annotateCurrentSpan({ "compaction.forced": force });

  const upTo = cutPoint(events, keepFor(contextWindow));
  const summary = upTo === undefined ? undefined : yield* summarise(events, upTo, request);

  if (summary === undefined) {
    yield* Effect.logWarning("The thread couldn't be compacted, so it goes on as it is");

    return false;
  }

  yield* record(claim, events, summary);

  return true;
});
