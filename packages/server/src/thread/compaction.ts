import { Config, Duration, Effect, Result, Schema } from "effect";
import { LanguageModel } from "effect/ai";

import { Model, toUsage } from "#model/model.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event } from "./events.ts";
import { buildPrompt, inPrompt, toToolkit } from "./prompt.ts";

/**
 * At what share of the context window, in percent, the thread is compacted before the next call to
 * the model. `LUMKIN_COMPACT_AT` sets it.
 */
const compactAt = Config.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  "LUMKIN_COMPACT_AT",
).pipe(Config.withDefault(80));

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
- Don't mention this summary, or that the conversation was shortened.
- Don't call tools. Reply with the summary only.`;

/** Asked when nothing has been summarised before. */
export const firstAsk = `Summarise the conversation above, so that it can go on without it. Only your summary and the latest messages will be kept, so anything you leave out is forgotten.

${sections}`;

/** Asked when the conversation above starts with an earlier summary. */
export const updateAsk = `Update the summary at the start of the conversation above with everything after it, into one summary. Only your summary and the latest messages will be kept, so anything you leave out is forgotten. Keep what the earlier summary says, unless something newer replaces it or it's done and no longer matters. Move requests that are now done from Open requests to Done.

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
}

/**
 * Summarises the start of the thread, if its prompt has grown past `LUMKIN_COMPACT_AT`, or at
 * once if `force`d, as when the provider found the prompt too long. Returns whether it did. A
 * summary that fails is left for next time, and the thread goes on as it was.
 */
export const compact = Effect.fn("thread.compact")(function* (
  claim: Claim,
  events: ReadonlyArray<Event>,
  request: Request,
  force = false,
) {
  const { provider, model, contextWindow } = yield* Model;
  const size = promptSize(events);
  const due = contextWindow !== undefined && size >= (contextWindow * (yield* compactAt)) / 100;

  if (!force && !due) {
    return false;
  }

  const keep = Math.min(keepAtMost, Math.floor((contextWindow ?? Infinity) / 10));
  const upTo = cutPoint(events, keep);

  yield* Effect.annotateCurrentSpan({
    "compaction.forced": force,
    "compaction.tokens_before": size,
  });

  if (upTo === undefined) {
    yield* Effect.logWarning("Nothing to compact, so the thread goes on as it is");

    return false;
  }

  // Up to the cut, with the earlier summary, if there is one.
  const covered = events.filter((event) => event.id <= upTo || event.type === "compacted");
  const ask = inPrompt(covered).summary === undefined ? firstAsk : updateAsk;
  const result = yield* LanguageModel.generateText({
    prompt: buildPrompt(covered, request.instructions, ask),
    toolkit: toToolkit(request.tools),
    toolChoice: "none",
    disableToolCallResolution: true,
  }).pipe(Effect.timeout(summaryLasts), Effect.result);

  if (Result.isFailure(result)) {
    yield* Effect.logWarning(
      "Couldn't summarise the thread, so it goes on as it is",
      result.failure,
    );

    return false;
  }

  const reply = result.success;
  const summary = reply.text.trim();

  // Cut short, it would leave things out without saying so.
  if (summary === "" || reply.finishReason !== "stop") {
    yield* Effect.logWarning(
      `The summary ended with "${reply.finishReason}", so the thread goes on as it is`,
    );

    return false;
  }

  const compacted = yield* appendEvent(claim, {
    type: "compacted",
    data: { upTo, summary, provider, model, usage: toUsage(reply.usage) },
  });

  yield* Effect.annotateCurrentSpan({
    "compaction.events": covered.length,
    "compaction.tokens_after": promptSize([...events, compacted]),
  });

  return true;
});
