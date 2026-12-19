import { expect, it } from "@effect/vitest";
import { Clock, Effect, Stream } from "effect";
import { TestClock } from "effect/testing";

import { keepConnected } from "./keep-connected.ts";

const connecting = Effect.fnUntraced(function* (answers: (attempt: number) => boolean) {
  const tries: Array<number> = [];

  yield* Stream.unwrap(
    Effect.map(Clock.currentTimeMillis, (now) => {
      tries.push(now);
      return answers(tries.length) ? Stream.make("connected") : Stream.empty;
    }),
  ).pipe(keepConnected, Stream.runDrain, Effect.forkScoped);

  return tries;
});

const waits = (tries: ReadonlyArray<number>) =>
  tries.slice(1).map((at, index) => at - (tries[index] ?? 0));

it.live("connects again soon, then waits longer, up to 2 seconds", () =>
  Effect.gen(function* () {
    const tries = yield* connecting(() => false);

    yield* TestClock.adjust("8 seconds");

    expect(waits(tries)).toEqual([100, 200, 400, 800, 1600, 2000, 2000]);
  }).pipe(Effect.provide(TestClock.layer())),
);

it.live("starts again from a short wait once it has connected", () =>
  Effect.gen(function* () {
    const tries = yield* connecting((attempt) => attempt === 5);

    yield* TestClock.adjust("2 seconds");

    expect(waits(tries)).toEqual([100, 200, 400, 800, 100, 200]);
  }).pipe(Effect.provide(TestClock.layer())),
);
