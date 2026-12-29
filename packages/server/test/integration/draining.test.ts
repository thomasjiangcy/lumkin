import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Ref } from "effect";
import { TestClock } from "effect/testing";

import { makeDraining } from "#draining.ts";

const stopping = Effect.fnUntraced(function* ({ drain }: ReturnType<typeof makeDraining>) {
  const program = yield* Effect.forkScoped(Effect.onInterrupt(Effect.never, () => drain));
  yield* Effect.yieldNow;
  const stopped = yield* Effect.forkScoped(Fiber.interrupt(program));
  yield* TestClock.adjust(Duration.zero);

  return Effect.sync(() => stopped.pollUnsafe() !== undefined);
});

it.live("stops at once when nothing is running", () =>
  Effect.gen(function* () {
    expect(yield* yield* stopping(makeDraining())).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
);

it.live("gives a reply that can be asked for again a few seconds", () =>
  Effect.gen(function* () {
    const draining = makeDraining();
    yield* Effect.forkScoped(draining.step(Effect.never));
    yield* Effect.yieldNow;
    const stopped = yield* stopping(draining);

    yield* TestClock.adjust(Duration.seconds(4));
    expect(yield* stopped).toBe(false);
    yield* TestClock.adjust(Duration.seconds(1));
    expect(yield* stopped).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
);

it.live("waits for what can't be repeated, and starts no more of it", () =>
  Effect.gen(function* () {
    const draining = makeDraining();
    const finish = yield* Deferred.make<void>();
    const ran = yield* Ref.make<ReadonlyArray<string>>([]);
    const run = (name: string) => Ref.update(ran, (names) => [...names, name]);
    yield* Effect.forkScoped(
      draining.step(
        Effect.andThen(
          draining.mustFinish(Effect.andThen(Deferred.await(finish), run("first"))),
          draining.mustFinish(run("second")),
        ),
      ),
    );
    yield* Effect.yieldNow;
    const stopped = yield* stopping(draining);

    yield* TestClock.adjust(Duration.minutes(4));
    expect(yield* stopped).toBe(false);
    yield* Deferred.succeed(finish, undefined);
    yield* TestClock.adjust(Duration.zero);
    expect(yield* stopped).toBe(true);
    expect(yield* Ref.get(ran)).toEqual(["first"]);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
);

it.live("stops anyway after five minutes", () =>
  Effect.gen(function* () {
    const draining = makeDraining();
    yield* Effect.forkScoped(draining.mustFinish(Effect.never));
    yield* Effect.yieldNow;
    const stopped = yield* stopping(draining);

    yield* TestClock.adjust(Duration.seconds(299));
    expect(yield* stopped).toBe(false);
    yield* TestClock.adjust(Duration.seconds(1));
    expect(yield* stopped).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
);
