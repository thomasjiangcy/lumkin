import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { turnFinished } from "@lumkin/api/events.ts";
import { claimThread, claimLasts, releaseClaim } from "#thread/claims.ts";
import { appendEvent, ClaimLost, readEvents } from "#thread/events.ts";
import { addInput, takeInputs, waitingInputs } from "#thread/queue.ts";
import { toListeners } from "#thread/updates.ts";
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

const claim = (threadId: number) =>
  Effect.gen(function* () {
    yield* addInput({ threadId, data: { content: [] } });

    return Option.getOrThrow(yield* claimThread());
  });

it.live("reads a thread's events in the order they were added", () =>
  Effect.gen(function* () {
    const one = yield* claim(1);
    const two = yield* claim(2);

    const first = yield* appendEvent(one, responded);
    yield* appendEvent(two, responded);
    const second = yield* appendEvent(one, { type: turnFinished, data: { reason: "done" } });

    expect(yield* readEvents(1)).toEqual([first, second]);
    expect(first.data).toEqual(responded.data);
    expect(second.data).toEqual({ reason: "done" });
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("never changes or deletes an event", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const event = yield* appendEvent(yield* claim(1), responded);

    yield* Effect.flip(sql`update events set type = 'changed'`);
    yield* Effect.flip(sql`delete from events`);
    yield* Effect.flip(
      sql`insert or replace into events values (${event.id}, 1, 'replaced', '""', 0)`,
    );

    expect(yield* readEvents(1)).toEqual([event]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("refuses events from a worker that has lost its claim", () =>
  Effect.gen(function* () {
    const lost = yield* claim(1);
    const refused = Effect.gen(function* () {
      const error = yield* Effect.flip(appendEvent(lost, responded));

      expect(error).toEqual(new ClaimLost({ threadId: 1 }));
      expect(yield* Effect.flip(takeInputs(lost))).toEqual(error);
      expect(yield* readEvents(1)).toEqual([]);
      expect(yield* waitingInputs(1)).toHaveLength(1);
    });

    yield* TestClock.adjust(claimLasts);
    const second = Option.getOrThrow(yield* claimThread());
    yield* refused;

    yield* releaseClaim(second);
    yield* refused;

    const third = Option.getOrThrow(yield* claimThread());
    yield* refused;

    const event = yield* appendEvent(third, responded);
    expect(yield* readEvents(1)).toEqual([event]);
  }).pipe(Effect.provide([NewDatabase, toListeners, TestClock.layer()])),
);
