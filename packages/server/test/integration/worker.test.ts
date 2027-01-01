import { expect, it } from "@effect/vitest";
import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Metric,
  Option,
  Queue,
  Ref,
  Tracer,
} from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { turnFinished } from "@lumkin/api/events.ts";
import { declineAsk, openAsk } from "#thread/asks.ts";
import { openCalls } from "#thread/calls.ts";
import { type Claim, claimThread, claimLasts } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { addToQueue } from "#thread/queue.ts";
import { addInput } from "./queueing.ts";
import { nextOnTelegram } from "../next-on-telegram.ts";
import { recordSent, threadFor } from "#external/threads.ts";
import { Draining, makeDraining } from "#draining.ts";
import { toListeners } from "#updates.ts";
import { Wakeup, inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { looks, runIteration, work } from "#thread/worker.ts";
import { Database } from "#database/database.ts";
import * as LocalFiles from "#files/local.ts";
import { inNewDataDirectory, main, NewWorkspace, owner, side } from "./new-database.ts";

const NewData = inNewDataDirectory(Layer.merge(Database, LocalFiles.layer));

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

const types = Effect.map(readEvents(main), (events) => events.map(({ type }) => type));

const finished = (claim: Claim, toolCallId: string) =>
  appendEvent(claim, {
    type: "tool-finished",
    data: { toolCallId, content: [], isError: false },
  });

const reply = Effect.fnUntraced(function* (claim: Claim) {
  yield* appendEvent(claim, responded);

  return "done" as const;
});

it.live("takes the input, runs a step and finishes the turn", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* runIteration(yield* claim, reply);

    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace])),
);

it.live("adds an input that arrives during a step to the same turn", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const claimed = yield* claim;

    yield* runIteration(claimed, (claim) =>
      Effect.andThen(
        addInput({ threadId: main, data: { authorId: owner, content: [] } }),
        reply(claim),
      ),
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
  }).pipe(Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace])),
);

it.live("runs the calls still waiting before it passes on what the owner answered", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const claimed = yield* claim;
    const called = (id: string) => ({ type: "toolCall" as const, id, name: "note", arguments: {} });
    const waiting = Effect.map(readEvents(main), (events) => openCalls(events).length > 0);

    yield* runIteration(claimed, (claim) =>
      Effect.gen(function* () {
        yield* appendEvent(claim, {
          ...responded,
          data: { ...responded.data, content: [called("a"), called("b")], stopReason: "toolUse" },
        });
        yield* finished(claim, "a");

        return "continue" as const;
      }),
    );
    yield* openAsk(main, "card", { kind: "model" });
    yield* declineAsk(main, "card");

    yield* runIteration(claimed, (claim) =>
      Effect.gen(function* () {
        expect(yield* waiting).toBe(true);
        yield* finished(claim, "b");

        return "continue" as const;
      }),
    );
    yield* runIteration(claimed, reply);

    expect(yield* types).toEqual([
      "input",
      "model-responded",
      "tool-finished",
      "tool-finished",
      "answered",
      "model-responded",
      turnFinished,
    ]);
  }).pipe(Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace])),
);

it.live(
  "sends what came before a call quietly, then the reply, also when cut off at its limit",
  () =>
    Effect.gen(function* () {
      const { id, threadId } = yield* threadFor("telegram", "7", "private");
      yield* addInput({ threadId, data: { authorId: owner, content: [] } });
      const says = (stopReason: "length" | "toolUse", text: string) =>
        Effect.fnUntraced(function* (claim: Claim) {
          yield* appendEvent(claim, {
            ...responded,
            data: { ...responded.data, stopReason, content: [{ type: "text", text }] },
          });

          return stopReason === "length" ? ("done" as const) : ("continue" as const);
        });
      const claimed = yield* claim;

      yield* runIteration(claimed, says("toolUse", " "));
      expect(Option.isNone(yield* nextOnTelegram(threadId))).toBe(true);

      yield* runIteration(claimed, says("toolUse", "Let me look."));
      const first = Option.getOrThrow(yield* nextOnTelegram(threadId));

      expect(first).toMatchObject({ kind: "reply", part: { plain: "Let me look.", silent: true } });
      yield* recordSent({ externalThreadId: id, externalId: "1", eventId: first.eventId, part: 0 });
      expect(Option.isNone(yield* nextOnTelegram(threadId))).toBe(true);

      yield* runIteration(claimed, says("length", "It's a long story, and"));
      expect(Option.getOrThrow(yield* nextOnTelegram(threadId))).toMatchObject({
        kind: "reply",
        part: { plain: "It's a long story, and", silent: false },
      });
    }).pipe(Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace])),
);

it.live("leaves the turn unfinished while there is more to do, or when a step fails", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const claimed = yield* claim;

    yield* runIteration(claimed, () => Effect.succeed("continue"));
    expect(yield* types).toEqual(["input"]);

    const error = yield* Effect.flip(runIteration(claimed, () => Effect.fail("stopped")));
    expect(error).toBe("stopped");
    expect(yield* types).toEqual(["input"]);
  }).pipe(Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace])),
);

it.live("works on several threads at a time", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const replied = yield* Deferred.make<void>();
    const step = Effect.fnUntraced(function* (claim: Claim) {
      if (claim.threadId === side) {
        const outcome = yield* reply(claim);
        yield* Deferred.succeed(replied, undefined);

        return outcome;
      }
      yield* Deferred.succeed(started, undefined);
      yield* Deferred.await(replied);

      return yield* reply(claim);
    });

    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Effect.forkScoped(Effect.all([work(step), work(step)], { concurrency: "unbounded" }));
    yield* Deferred.await(started);
    yield* addInput({ threadId: side, data: { authorId: owner, content: [] } });
    yield* Effect.repeat(Effect.delay(types, "10 millis"), { until: (all) => all.length === 3 });

    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace]),
  ),
);

it.live("starts at once when woken, without waiting for its next look", () =>
  Effect.gen(function* () {
    const { wake, nextWake } = yield* Wakeup;
    const waiting = yield* Deferred.make<void>();
    const replied = yield* Deferred.make<void>();
    const step = (claim: Claim) =>
      Effect.tap(reply(claim), () => Deferred.succeed(replied, undefined));

    const watched = Effect.map(nextWake, (wait) =>
      Effect.andThen(Deferred.succeed(waiting, undefined), wait),
    );
    yield* Effect.forkScoped(
      Effect.provideService(work(step), Wakeup, { wake, nextWake: watched }),
    );
    yield* Deferred.await(waiting);

    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* wake;

    yield* Deferred.await(replied);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

it.live("looks when woken, when a claim runs out, or after a minute; traces looks with work", () =>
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
    yield* TestClock.adjust(Duration.seconds(59));
    expect(yield* Queue.size(waiting)).toBe(0);
    yield* TestClock.adjust(Duration.seconds(1));
    yield* Queue.take(waiting);
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* claim;
    yield* wake;
    yield* Queue.take(waiting);
    yield* TestClock.adjust(claimLasts);
    yield* Queue.take(waiting);

    const count = (trigger: string, found: boolean) =>
      Effect.map(
        Metric.value(Metric.withAttributes(looks, { trigger, found: String(found) })),
        ({ count }) => count,
      );
    expect({
      again: yield* count("again", false),
      wake: yield* count("wake", false),
      timer: yield* count("timer", true),
      emptyTimer: yield* count("timer", false),
    }).toEqual({ again: 2, wake: 1, timer: 1, emptyTimer: 1 });
    expect(spans).toContain("worker.work");
    expect(spans).not.toContain("claims.claim");
    expect(spans).not.toContain("claims.release");
  }).pipe(
    Effect.scoped,
    Effect.provideService(Metric.MetricRegistry, new Map()),
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

it.live("releases the claim when it is stopped", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const worker = yield* Effect.forkChild(
      work(() => Effect.andThen(Deferred.succeed(started, undefined), Effect.never)),
    );
    yield* Deferred.await(started);

    yield* Fiber.interrupt(worker);

    expect((yield* claim).threadId).toBe(main);
  }).pipe(Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace])),
);

it.live("takes nothing new once Lumkin is stopping, and leaves it for the next one", () =>
  Effect.gen(function* () {
    const draining = makeDraining();
    const started = yield* Queue.unbounded<string>();
    const finish = yield* Deferred.make<void>();
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Effect.forkScoped(
      work((claim) =>
        Queue.offer(started, claim.threadId).pipe(
          Effect.andThen(Deferred.await(finish)),
          Effect.andThen(reply(claim)),
        ),
      ).pipe(Effect.provideService(Draining, draining)),
    );
    yield* Queue.take(started);

    const drained = yield* Effect.forkScoped(draining.drain);
    yield* Effect.repeat(draining.begun, { until: (begun) => begun });
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Deferred.succeed(finish, undefined);
    yield* Fiber.join(drained);
    yield* Effect.sleep("200 millis");

    expect(yield* Queue.size(started)).toBe(0);
    expect(yield* types).toEqual(["input", "model-responded"]);
    expect((yield* claim).threadId).toBe(main);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace]),
  ),
);

it.live("keeps its claim during a long step", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const finish = yield* Deferred.make<void>();
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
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
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

it.live("stops a step whose claim is lost", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const started = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Effect.forkScoped(
      work(() =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
        ),
      ),
    );
    yield* Deferred.await(started);

    yield* sql`update claims set expires_at = 0`;
    const other = yield* claim;
    yield* TestClock.adjust(Duration.divideUnsafe(claimLasts, 2));

    yield* Deferred.await(stopped);
    yield* appendEvent(other, responded);
    expect(yield* types).toEqual(["input", "model-responded"]);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

const tried = (attempts: Queue.Queue<void>, after: Duration.Input, times: number) =>
  Effect.andThen(
    TestClock.adjust(after),
    Effect.repeat(Effect.andThen(Effect.yieldNow, Queue.size(attempts)), {
      until: (size) => size === times,
    }),
  );

const reasons = Effect.map(readEvents(main), (events) =>
  events.flatMap((event) => (event.type === turnFinished ? [event.data.reason] : [])),
);

it.live("tries a step that fails again 2 seconds later, also when the failure is a bug", () =>
  Effect.gen(function* () {
    const attempts = yield* Queue.unbounded<void>();
    const step = (claim: Claim) =>
      Effect.gen(function* () {
        yield* Queue.offer(attempts, undefined);

        return (yield* Queue.size(attempts)) === 1
          ? yield* Effect.die(new Error("A bug."))
          : yield* reply(claim);
      });
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Effect.forkScoped(work(step));
    yield* tried(attempts, 0, 1);

    yield* TestClock.adjust(Duration.seconds(1));
    expect(yield* Queue.size(attempts)).toBe(1);

    yield* tried(attempts, Duration.seconds(1), 2);
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, types), {
      until: (all) => all.length === 3,
    });
    expect(yield* types).toEqual(["input", "model-responded", turnFinished]);
    expect(yield* reasons).toEqual(["done"]);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

it.live("ends the turn as failed when a step fails four times in a row", () =>
  Effect.gen(function* () {
    const attempts = yield* Queue.unbounded<void>();
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Effect.forkScoped(
      work(() => Effect.andThen(Queue.offer(attempts, undefined), Effect.fail("failed"))),
    );

    yield* tried(attempts, 0, 1);
    yield* tried(attempts, Duration.seconds(2), 2);
    yield* tried(attempts, Duration.seconds(4), 3);
    yield* TestClock.adjust(Duration.seconds(7));
    expect(yield* types).toEqual(["input"]);

    yield* tried(attempts, Duration.seconds(1), 4);
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, types), {
      until: (all) => all.length === 2,
    });
    expect(yield* reasons).toEqual(["failed"]);

    yield* TestClock.adjust(Duration.minutes(1));
    expect(yield* Queue.size(attempts)).toBe(4);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

it.live("doesn't try a step again when its claim is lost", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const attempts = yield* Queue.unbounded<void>();
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* Effect.forkScoped(
      work((claimed) =>
        Effect.gen(function* () {
          yield* Queue.offer(attempts, undefined);
          yield* sql`update claims set expires_at = 0`;
          yield* claim;

          return yield* reply(claimed);
        }),
      ),
    );
    yield* tried(attempts, 0, 1);

    yield* TestClock.adjust(Duration.seconds(14));
    expect(yield* Queue.size(attempts)).toBe(1);
    expect(yield* types).toEqual(["input"]);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace, TestClock.layer()]),
  ),
);

it.live("says what needs no model while none is connected, and keeps the rest for later", () =>
  Effect.gen(function* () {
    const ready = yield* Ref.make(false);
    const { wake } = yield* Wakeup;
    const until = (length: number) =>
      Effect.repeat(Effect.andThen(Effect.sleep("10 millis"), types), {
        until: (all) => all.length === length,
      });

    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    yield* addToQueue(main, {
      kind: "notice",
      data: { content: [{ type: "text", text: "Bins go out today." }] },
    });
    yield* Effect.forkScoped(work(reply, Ref.get(ready)));

    yield* until(2);
    yield* Effect.sleep("50 millis");
    expect(yield* types).toEqual(["sent", turnFinished]);

    yield* Ref.set(ready, true);
    yield* wake;
    yield* until(5);
    expect((yield* types).slice(2)).toEqual(["input", "model-responded", turnFinished]);
  }).pipe(
    Effect.scoped,
    Effect.provide([NewData, inProcess, toListeners, toWorkers, NewWorkspace]),
  ),
);
