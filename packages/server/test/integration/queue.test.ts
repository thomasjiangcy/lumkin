import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Metric, Option, Tracer } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { claimThread } from "#thread/claims.ts";
import { readEvents } from "#thread/events.ts";
import { addInput, oldestWait, takeInputs, WatchQueue, waitingInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { NewDatabase } from "./new-database.ts";

const claim = Effect.map(claimThread(), Option.getOrThrow);

it.live("moves waiting inputs into the thread's events in order", () =>
  Effect.gen(function* () {
    const first = yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "first" }] },
    });
    const other = yield* addInput({
      threadId: 2,
      data: { authorId: 1, content: [{ type: "text", text: "another thread" }] },
    });
    const second = yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "second" }] },
    });

    expect(yield* waitingInputs(1)).toEqual([first, second]);
    expect(yield* readEvents(1)).toEqual([]);

    const claimed = yield* claim;
    const taken = yield* takeInputs(claimed);

    expect(taken.map(({ type, data }) => ({ type, data }))).toEqual(
      [first, second].map(({ id, data, createdAt }) => ({
        type: "input",
        data: { queueId: id, authorId: 1, receivedAt: createdAt, content: data.content },
      })),
    );
    expect(yield* readEvents(1)).toEqual(taken);
    expect(yield* waitingInputs(1)).toEqual([]);
    expect(yield* waitingInputs(2)).toEqual([other]);
    expect(yield* takeInputs(claimed)).toEqual([]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("never uses a queue id twice", () =>
  Effect.gen(function* () {
    const first = yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "first" }] },
    });
    yield* takeInputs(yield* claim);
    const second = yield* addInput({
      threadId: 1,
      data: { authorId: 1, content: [{ type: "text", text: "second" }] },
    });

    expect(second.id).toBeGreaterThan(first.id);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("leaves inputs waiting when taking them fails", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const inputs = [
      yield* addInput({
        threadId: 1,
        data: { authorId: 1, content: [{ type: "text", text: "first" }] },
      }),
      yield* addInput({
        threadId: 1,
        data: { authorId: 1, content: [{ type: "text", text: "second" }] },
      }),
    ];

    yield* sql`
      create trigger fail_second before insert on events
      when (select count(*) from events) = 1
      begin select raise(abort, 'failed'); end
    `;
    const error = yield* Effect.flip(takeInputs(yield* claim));

    expect(error._tag).toBe("SqlError");

    expect(yield* waitingInputs(1)).toEqual(inputs);
    expect(yield* readEvents(1)).toEqual([]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("moves each input once when several fibers add and take", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: 1, data: { authorId: 1, content: [] } });
    const claimed = yield* claim;
    const add = Effect.forEach(Array.from({ length: 50 }), () =>
      addInput({ threadId: 1, data: { authorId: 1, content: [] } }),
    );
    const take = Effect.repeat(takeInputs(claimed), { times: 50 });

    yield* Effect.all([add, add, take, take], { concurrency: "unbounded" });
    yield* takeInputs(claimed);

    const events = yield* readEvents(1);
    const queueIds = events.map((event) =>
      event.type === "input" ? event.data.queueId : undefined,
    );

    expect(queueIds).toEqual(Array.from({ length: 101 }, (_, index) => index + 1));
    expect(yield* waitingInputs(1)).toEqual([]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("records on its span how long the oldest input waited", () =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);

        return span;
      },
    });
    yield* addInput({ threadId: 1, data: { authorId: 1, content: [] } });
    yield* TestClock.adjust(Duration.millis(300));
    yield* addInput({ threadId: 1, data: { authorId: 1, content: [] } });
    yield* TestClock.adjust(Duration.millis(100));

    yield* Effect.withTracer(takeInputs(yield* claim), tracer);

    const taken = spans.find(({ name }) => name === "queue.take");
    expect(Object.fromEntries(taken?.attributes ?? [])).toMatchObject({
      "queue.inputs": 2,
      "queue.wait_ms": 400,
    });
  }).pipe(Effect.provide([NewDatabase, toListeners, TestClock.layer()])),
);

it.live("keeps measuring how long the oldest input has waited, while none is taken", () =>
  Effect.gen(function* () {
    const waited = Effect.map(Metric.value(oldestWait), ({ value }) => value);
    yield* addInput({ threadId: 1, data: { authorId: 1, content: [] } });
    yield* TestClock.adjust(Duration.millis(300));
    yield* addInput({ threadId: 2, data: { authorId: 1, content: [] } });

    // Measures once at the start, then every 5 seconds.
    yield* Layer.build(WatchQueue);
    yield* TestClock.adjust(Duration.zero);
    expect(yield* waited).toBe(300);
    yield* TestClock.adjust(Duration.seconds(5));
    expect(yield* waited).toBe(5300);

    yield* takeInputs(yield* claim);
    yield* takeInputs(yield* claim);
    yield* TestClock.adjust(Duration.seconds(5));
    expect(yield* waited).toBe(0);
  }).pipe(
    Effect.scoped,
    Effect.provideService(Metric.MetricRegistry, new Map()),
    Effect.provide([NewDatabase, toListeners, TestClock.layer()]),
  ),
);
