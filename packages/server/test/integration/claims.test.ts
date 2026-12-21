import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { turnFinished } from "@lumkin/api/events.ts";
import { startThread, startThreadOn } from "#thread/threads.ts";
import { declineAsk, openAsk } from "#thread/asks.ts";
import { claimThread, claimLasts, releaseClaim } from "#thread/claims.ts";
import { appendEvent } from "#thread/events.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { NewDatabase } from "./new-database.ts";

const responded = {
  type: "model-responded",
  data: {
    api: "test",
    provider: "test",
    model: "test",
    content: [{ type: "text", text: "hello", providerData: { id: "1" } }],
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    stopReason: "stop",
  },
} as const;

const claimed = Effect.map(
  claimThread(),
  Option.match({ onNone: () => undefined, onSome: ({ threadId }) => threadId }),
);

it.live("claims a thread with something to do", () =>
  Effect.gen(function* () {
    expect(yield* claimed).toBeUndefined();

    yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "waiting" }] },
    });
    const waiting = Option.getOrThrow(yield* claimThread());
    expect(waiting.threadId).toBe(1);
    yield* takeInputs(waiting);
    yield* releaseClaim(waiting);

    const unfinished = Option.getOrThrow(yield* claimThread());
    expect(unfinished.threadId).toBe(1);
    yield* appendEvent(unfinished, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(unfinished);

    expect(yield* claimed).toBeUndefined();

    yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "the next turn" }] },
    });
    expect(yield* claimed).toBe(1);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("claims a thread with a card open, and again once the card is answered", () =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "search" }] },
    });
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    yield* openAsk(1, "call_0", { kind: "search" });
    yield* releaseClaim(claim);

    const carrying = Option.getOrThrow(yield* claimThread());
    expect(carrying.threadId).toBe(1);
    yield* appendEvent(carrying, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(carrying);

    expect(yield* claimed).toBeUndefined();

    yield* declineAsk(1, "call_0");
    expect(yield* claimed).toBe(1);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("lets only one worker claim a thread, without blocking others", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: 1, data: { authorId: 1, content: [] } });
    yield* addInput({ threadId: 2, data: { authorId: 1, content: [] } });

    const all = yield* Effect.all([claimed, claimed, claimed, claimed], {
      concurrency: "unbounded",
    });

    expect(new Set(all)).toEqual(new Set([1, 2, undefined]));
    expect(all.filter((id) => id !== undefined)).toHaveLength(2);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("claims the thread that was active longest ago", () =>
  Effect.gen(function* () {
    yield* startThread();
    const claims = yield* Effect.forEach([1, 2, 3], (threadId) =>
      Effect.gen(function* () {
        yield* addInput({ threadId, data: { authorId: 1, content: [] } });
        const claim = Option.getOrThrow(yield* claimThread());
        yield* takeInputs(claim);

        return claim;
      }),
    );
    for (const claim of claims) {
      if (claim.threadId === 1) {
        yield* appendEvent(claim, responded);
      }
      yield* releaseClaim(claim);
    }

    expect([yield* claimed, yield* claimed, yield* claimed]).toEqual([2, 3, 1]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("lets another worker claim a thread once the claim expires", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: 1, data: { authorId: 1, content: [] } });
    const first = Option.getOrThrow(yield* claimThread());

    yield* TestClock.adjust(claimLasts);
    const second = Option.getOrThrow(yield* claimThread());
    expect(second.id).toBeGreaterThan(first.id);

    yield* releaseClaim(first);
    expect(yield* claimed).toBeUndefined();

    yield* releaseClaim(second);
    expect(yield* claimed).toBe(1);
  }).pipe(Effect.provide([NewDatabase, toListeners, TestClock.layer()])),
);

it.live("leaves a thread on a message unclaimed until main finishes the turn it's in", () =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "Plan a trip." }] },
    });
    const main = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(main);
    const thread = yield* startThreadOn(1);
    yield* addInput({
      threadId: thread,
      data: { authorId: 1, content: [{ type: "text", text: "Hotels?" }] },
    });

    expect(yield* claimed).toBeUndefined();

    yield* appendEvent(main, { type: turnFinished, data: { reason: "done" } });
    expect(yield* claimed).toBe(thread);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);
