import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Metric, Option, Queue, Tracer } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { turnFinished } from "@lumkin/api/events.ts";
import { type Claim, claimThread, claimLasts } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { addInput } from "#thread/queue.ts";
import { toListeners } from "#thread/updates.ts";
import { Wakeup, inProcess } from "#thread/wakeup.ts";
import { looks, runIteration, work } from "#thread/worker.ts";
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

const claim = Effect.map(claimThread(), Option.getOrThrow);

const types = Effect.map(readEvents(1), (events) => events.map(({ type }) => type));

const reply = Effect.fnUntraced(function* (claim: Claim) {
  yield* appendEvent(claim, responded);

  return "done" as const;
});

it.live("takes the input, runs a step and finishes the turn", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* runIteration(yield* claim, reply);

    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(Effect.provide([NewDatabase, inProcess, toListeners])),
);

it.live("adds an input that arrives during a step to the same turn", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: 1, data: { content: [] } });
    const claimed = yield* claim;

    yield* runIteration(claimed, (claim) =>
      Effect.andThen(addInput({ threadId: 1, data: { content: [] } }), reply(claim)),
    );
    expect(yield* types).toEqual(["input", "model-responded"]);

    yield* runIteration(claimed, reply);
    expect(yield* types).toEqual([
      "input",
      "model-responded",
      "input",
      "model-responded",
      turnFinished,
    ]);
  }).pipe(Effect.provide([NewDatabase, inProcess, toListeners])),
);

it.live("leaves the turn unfinished while there is more to do, or when a step fails", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: 1, data: { content: [] } });
    const claimed = yield* claim;

    yield* runIteration(claimed, () => Effect.succeed("continue"));
    expect(yield* types).toEqual(["input"]);

    const error = yield* Effect.flip(runIteration(claimed, () => Effect.fail("stopped")));
    expect(error).toBe("stopped");
    expect(yield* types).toEqual(["input"]);
  }).pipe(Effect.provide([NewDatabase, inProcess, toListeners])),
);

it.live("works on several threads at a time", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const replied = yield* Deferred.make<void>();
    const step = Effect.fnUntraced(function* (claim: Claim) {
      if (claim.threadId === 2) {
        const outcome = yield* reply(claim);
        yield* Deferred.succeed(replied, undefined);

        return outcome;
      }
      yield* Deferred.succeed(started, undefined);
      yield* Deferred.await(replied);

      return yield* reply(claim);
    });

    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* Effect.forkScoped(Effect.all([work(step), work(step)], { concurrency: "unbounded" }));
    yield* Deferred.await(started);
    yield* addInput({ threadId: 2, data: { content: [] } });
    yield* Effect.repeat(Effect.delay(types, "10 millis"), { until: (all) => all.length === 3 });

    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(Effect.scoped, Effect.provide([NewDatabase, inProcess, toListeners])),
);

it.live("starts at once when woken, without waiting for its next look", () =>
  Effect.gen(function* () {
    const { wake, nextWake } = yield* Wakeup;
    const waiting = yield* Deferred.make<void>();
    const replied = yield* Deferred.make<void>();
    const step = (claim: Claim) =>
      Effect.tap(reply(claim), () => Deferred.succeed(replied, undefined));

    // Tells the test when the worker has found nothing to do and is waiting.
    const watched = Effect.map(nextWake, (wait) =>
      Effect.andThen(Deferred.succeed(waiting, undefined), wait),
    );
    yield* Effect.forkScoped(
      Effect.provideService(work(step), Wakeup, { wake, nextWake: watched }),
    );
    yield* Deferred.await(waiting);

    // The clock never moves, so only the wake-up can start the step.
    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* wake;

    yield* Deferred.await(replied);
  }).pipe(Effect.scoped, Effect.provide([NewDatabase, inProcess, toListeners, TestClock.layer()])),
);

it.live("counts its looks, and traces only those that found work", () =>
  Effect.gen(function* () {
    const spans: Array<string> = [];
    const tracer = Tracer.make({
      span: (options) => {
        spans.push(options.name);

        return new Tracer.NativeSpan(options);
      },
    });
    const { wake, nextWake } = yield* Wakeup;
    const waiting = yield* Queue.unbounded<void>();
    const watched = Effect.map(nextWake, (wait) =>
      Effect.andThen(Queue.offer(waiting, undefined), wait),
    );
    yield* Effect.forkScoped(
      work(reply).pipe(
        Effect.provideService(Wakeup, { wake, nextWake: watched }),
        Effect.withTracer(tracer),
      ),
    );

    yield* Queue.take(waiting);
    yield* TestClock.adjust(Duration.seconds(1));
    yield* Queue.take(waiting);
    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* wake;
    yield* Queue.take(waiting);

    const count = (trigger: string, found: boolean) =>
      Effect.map(
        Metric.value(Metric.withAttributes(looks, { trigger, found: String(found) })),
        ({ count }) => count,
      );
    // The first look, and the one after the step, find nothing.
    expect({
      again: yield* count("again", false),
      timer: yield* count("timer", false),
      wake: yield* count("wake", true),
    }).toEqual({ again: 2, timer: 1, wake: 1 });
    expect(spans).toContain("worker.work");
    expect(spans).not.toContain("claims.claim");
    expect(spans).not.toContain("claims.release");
  }).pipe(
    Effect.scoped,
    Effect.provideService(Metric.MetricRegistry, new Map()),
    Effect.provide([NewDatabase, inProcess, toListeners, TestClock.layer()]),
  ),
);

it.live("releases the claim when it is stopped", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    yield* addInput({ threadId: 1, data: { content: [] } });
    const worker = yield* Effect.forkChild(
      work(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)),
    );
    yield* Deferred.await(started);

    yield* Fiber.interrupt(worker);

    expect((yield* claim).threadId).toBe(1);
  }).pipe(Effect.provide([NewDatabase, inProcess, toListeners])),
);

it.live("keeps its claim during a long step", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* Effect.forkScoped(
      work((claim) =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Deferred.await(finish)),
          Effect.andThen(reply(claim)),
        ),
      ),
    );
    yield* Deferred.await(started);

    for (let n = 0; n < 10; n++) {
      yield* TestClock.adjust(Duration.divideUnsafe(claimLasts, 2));
      expect(yield* claimThread()).toEqual(Option.none());
    }
    yield* Deferred.succeed(finish, undefined);
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, types), {
      until: (all) => all.length === 3,
    });

    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(Effect.scoped, Effect.provide([NewDatabase, inProcess, toListeners, TestClock.layer()])),
);

it.live("stops a step whose claim is lost", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const started = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* Effect.forkScoped(
      work(() =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
        ),
      ),
    );
    yield* Deferred.await(started);

    // As if this worker had been frozen until its claim expired.
    yield* sql`update claims set expires_at = 0`;
    const other = yield* claim;
    yield* TestClock.adjust(Duration.divideUnsafe(claimLasts, 2));

    yield* Deferred.await(stopped);
    yield* appendEvent(other, responded);
    expect(yield* types).toEqual(["input", "model-responded"]);
  }).pipe(Effect.scoped, Effect.provide([NewDatabase, inProcess, toListeners, TestClock.layer()])),
);

it.live("retries a failed step once its claim expires", () =>
  Effect.gen(function* () {
    const attempts = yield* Queue.unbounded<void>();
    const step = (claim: Claim) =>
      Effect.gen(function* () {
        yield* Queue.offer(attempts, undefined);

        return (yield* Queue.size(attempts)) === 1
          ? yield* Effect.fail("failed")
          : yield* reply(claim);
      });
    yield* addInput({ threadId: 1, data: { content: [] } });
    yield* Effect.forkScoped(work(step));
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, Queue.size(attempts)), {
      until: (size) => size === 1,
    });

    yield* TestClock.adjust(Duration.divideUnsafe(claimLasts, 2));
    expect(yield* Queue.size(attempts)).toBe(1);

    yield* TestClock.adjust(claimLasts);
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, types), {
      until: (all) => all.length === 3,
    });
    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(Effect.scoped, Effect.provide([NewDatabase, inProcess, toListeners, TestClock.layer()])),
);
