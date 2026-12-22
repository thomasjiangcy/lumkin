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
import { main, NewDatabase, owner, side } from "./new-database.ts";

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
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "waiting" }] },
    });
    const waiting = Option.getOrThrow(yield* claimThread());
    expect(waiting.threadId).toBe(main);
    yield* takeInputs(waiting);
    yield* releaseClaim(waiting);

    const unfinished = Option.getOrThrow(yield* claimThread());
    expect(unfinished.threadId).toBe(main);
    yield* appendEvent(unfinished, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(unfinished);

    expect(yield* claimed).toBeUndefined();

    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "the next turn" }] },
    });
    expect(yield* claimed).toBe(main);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("claims a thread with a card open, and again once the card is answered", () =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "search" }] },
    });
    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);
    yield* openAsk(main, "call_0", { kind: "search" });
    yield* releaseClaim(claim);

    const carrying = Option.getOrThrow(yield* claimThread());
    expect(carrying.threadId).toBe(main);
    yield* appendEvent(carrying, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(carrying);

    expect(yield* claimed).toBeUndefined();

    yield* declineAsk(main, "call_0");
    expect(yield* claimed).toBe(main);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("lets only one worker claim a thread, without blocking others", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* addInput({ threadId: side, data: { authorId: owner, content: [] } });

    const all = yield* Effect.all([claimed, claimed, claimed, claimed], {
      concurrency: "unbounded",
    });

    expect(new Set(all)).toEqual(new Set([main, side, undefined]));
    expect(all.filter((id) => id !== undefined)).toHaveLength(2);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("claims the thread that was active longest ago", () =>
  Effect.gen(function* () {
    const third = yield* startThread();
    const claims = yield* Effect.forEach([main, side, third], (threadId) =>
      Effect.gen(function* () {
        yield* addInput({ threadId, data: { authorId: owner, content: [] } });
        const claim = Option.getOrThrow(yield* claimThread());
        yield* takeInputs(claim);

        return claim;
      }),
    );
    for (const claim of claims) {
      if (claim.threadId === main) {
        yield* appendEvent(claim, responded);
      }
      yield* releaseClaim(claim);
    }

    expect([yield* claimed, yield* claimed, yield* claimed]).toEqual([side, third, main]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("lets another worker claim a thread once the claim expires", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const first = Option.getOrThrow(yield* claimThread());

    yield* TestClock.adjust(claimLasts);
    const second = Option.getOrThrow(yield* claimThread());
    expect(second.id).not.toBe(first.id);

    yield* releaseClaim(first);
    expect(yield* claimed).toBeUndefined();

    yield* releaseClaim(second);
    expect(yield* claimed).toBe(main);
  }).pipe(Effect.provide([NewDatabase, toListeners, TestClock.layer()])),
);

it.live("leaves a thread on a message unclaimed until main finishes the turn it's in", () =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Plan a trip." }] },
    });
    const inMain = Option.getOrThrow(yield* claimThread());
    const [asked] = yield* takeInputs(inMain);
    const thread = yield* startThreadOn(asked?.id ?? "");
    yield* addInput({
      threadId: thread,
      data: { authorId: owner, content: [{ type: "text", text: "Hotels?" }] },
    });

    expect(yield* claimed).toBeUndefined();

    yield* appendEvent(inMain, { type: turnFinished, data: { reason: "done" } });
    expect(yield* claimed).toBe(thread);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);
