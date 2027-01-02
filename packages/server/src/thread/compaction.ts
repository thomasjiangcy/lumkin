import { Duration, Effect, Result } from "effect";
import { LanguageModel } from "effect/ai";

import { Model, toUsage, whole, PreparePrompt } from "#model/model.ts";
import type { RegisteredTool } from "#tools/registry.ts";
import { openCalls } from "./calls.ts";
import type { Claim } from "./claims.ts";
import { appendEvent, type Event } from "./events.ts";
import { buildPrompt, type Fork, inPrompt, pinnedAtStart, toldSince, toToolkit } from "./prompt.ts";
import { loadFiles } from "./attachments.ts";
import { type Summary, Summaries } from "./summaries.ts";
import { unopenedIn } from "./unopened.ts";

const compactAt = 80;

const mustCompactAt = 95;

const keepAtMost = 20_000;

const summaryLasts = Duration.minutes(10);

const sections = `Use these sections, leaving out any that would be empty:

## About the people here
- Facts and preferences the owner, and anyone else who writes here, has shared: people, places, routines, likes and dislikes.

## Open requests
- What was asked for that isn't done or answered yet, and anything you said you'd do. Keep the exact words.

## Decisions
- What was decided, and why.

## Done
- What was done, briefly, and where its results are, such as files, notes or links.

## Details to keep
- Exact names, dates, times, amounts, addresses, links, file paths and commands that may be needed again.

Rules:
- Write short bullets, not paragraphs.
- Keep only what people said and what was done. When it wasn't the owner, say who it was. Leave out your instructions and tools, any notes about them changing, and what only <notes> say, since you'll be given today's again.
- Where two things disagree, keep the newer.
- Don't mention this summary, or that the thread was shortened.
- Don't call tools. Reply with the summary only.`;

export const firstAsk = `Summarise the thread above, so that it can go on without it. Only your summary and the latest messages will be kept, so anything you leave out is forgotten.

${sections}`;

export const updateAsk = `Update the summary at the start of the thread above with everything after it, into one summary. Only your summary and the latest messages will be kept, so anything you leave out is forgotten. Keep what the earlier summary says, unless something newer replaces it or it's done and no longer matters. Move requests that are now done from Open requests to Done.

${sections}`;

const estimate = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);

const sizeOf = (event: Event) => {
  switch (event.type) {
    case "instructions":
      return 0;
    case "pinned-notes":
      return estimate(event.data.notes);
    case "notes-found":
      return estimate(event.data.added);
    default:
      return estimate(event.data);
  }
};

const sum = (sizes: ReadonlyArray<number>) => sizes.reduce((total, size) => total + size, 0);

export const promptSize = (events: ReadonlyArray<Event>) => {
  const latest = events.findLast((event) => event.type === "compacted");
  const { summary, recent, kept } = inPrompt(events);
  const last = kept.findLastIndex(
    (event) =>
      event.type === "model-responded" &&
      event.data.stopReason !== "error" &&
      event.seq > (latest?.seq ?? 0),
  );
  const measured = kept[last];

  if (measured?.type !== "model-responded") {
    return (
      sum([summary, recent].map((part) => (part === undefined ? 0 : estimate(part)))) +
      sum(kept.map(sizeOf))
    );
  }

  const { input, cacheRead, cacheWrite, output } = measured.data.usage;

  return input + cacheRead + cacheWrite + output + sum(kept.slice(last + 1).map(sizeOf));
};

export const cutPoint = (events: ReadonlyArray<Event>, keep: number) => {
  const { kept } = inPrompt(events);
  const lastBefore = (index: number) => Math.max(...kept.slice(0, index).map(({ seq }) => seq));
  let size = 0;
  let latest: number | undefined;

  for (let index = kept.length - 1; index >= 1; index--) {
    const event = kept[index];

    if (event === undefined) {
      continue;
    }

    size += sizeOf(event);

    const starts =
      (event.type === "input" ||
        (event.type === "model-responded" && event.data.stopReason !== "error")) &&
      openCalls(kept.slice(0, index)).length === 0;

    if (starts) {
      latest ??= index;

      if (size >= keep) {
        return lastBefore(index);
      }
    }
  }

  return latest === undefined ? undefined : lastBefore(latest);
};

export interface Request {
  readonly tools: ReadonlyArray<RegisteredTool>;
  readonly workspace: boolean;
  readonly fork: Fork | undefined;
  readonly setupId: string;
}

const keepFor = (contextWindow: number | undefined) =>
  Math.min(keepAtMost, Math.floor((contextWindow ?? Infinity) / 10));

const reached = (
  events: ReadonlyArray<Event>,
  contextWindow: number | undefined,
  percent: number,
) => contextWindow !== undefined && promptSize(events) >= (contextWindow * percent) / 100;

export const covered = (events: ReadonlyArray<Event>, upTo: number) => {
  const [first] = toldSince(events);
  const pinned = pinnedAtStart(events);

  return events.filter(
    (event) =>
      event.seq <= upTo || event.type === "compacted" || event === first || event === pinned,
  );
};

const summarise = Effect.fn("thread.summarise")(function* (
  events: ReadonlyArray<Event>,
  upTo: number,
  request: Request,
) {
  const { provider, model } = yield* Model;
  const summarised = covered(events, upTo);
  const after = summarised.findLast((event) => event.type === "compacted")?.id;
  const prepare = yield* PreparePrompt;
  const result = yield* LanguageModel.streamText({
    prompt: prepare(
      buildPrompt(summarised, {
        ask: after === undefined ? firstAsk : updateAsk,
        fork: request.fork,
        files: yield* loadFiles(inPrompt(summarised).kept, undefined, unopenedIn(events)),
        workspace: request.workspace,
      }),
    ),
    toolkit: toToolkit(request.tools),
    toolChoice: "none",
    disableToolCallResolution: true,
  }).pipe(whole, Effect.timeout(summaryLasts), Effect.result);

  yield* Effect.annotateCurrentSpan({ "compaction.events": summarised.length });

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
    data: { upTo, summary, provider, model, setupId: request.setupId, usage: toUsage(reply.usage) },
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

export const prepareSummary = Effect.fn("thread.prepareSummary")(function* (
  threadId: string,
  events: ReadonlyArray<Event>,
  request: Request,
) {
  const { contextWindow } = yield* Model;

  if (!reached(events, contextWindow, compactAt)) {
    return;
  }

  const upTo = cutPoint(events, keepFor(contextWindow));

  if (upTo !== undefined) {
    const { prepare } = yield* Summaries;

    yield* prepare(threadId, summarise(events, upTo, request));
  }
});

const lastAccepted = (events: ReadonlyArray<Event>, upTo: number) => {
  const replied = events.findLast(
    (event) =>
      event.seq <= upTo && event.type === "model-responded" && event.data.stopReason !== "error",
  );

  return replied === undefined ? undefined : replied.seq - 1;
};

export const prepareSummaryOf = Effect.fn("thread.prepareSummaryOf")(function* (
  threadId: string,
  events: ReadonlyArray<Event>,
  { after, data: { upTo, recent } }: { readonly after: string; readonly data: Summary["data"] },
  request: Request,
) {
  const { prepare } = yield* Summaries;
  const accepted = lastAccepted(events, upTo);

  if (accepted === undefined) {
    return;
  }

  yield* prepare(
    threadId,
    summarise(events, accepted, request).pipe(
      Effect.map((summary) =>
        summary === undefined
          ? undefined
          : {
              data: { ...summary.data, upTo, ...(recent === undefined ? {} : { recent }) },
              after,
            },
      ),
    ),
  );
});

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

  if (ready !== undefined && ready.after === latest) {
    yield* Effect.annotateCurrentSpan({ "compaction.ready": true });
    yield* record(claim, events, ready);

    return true;
  }

  if (!force && !reached(events, contextWindow, mustCompactAt)) {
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
