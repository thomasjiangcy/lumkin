import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import { onceStarted, OtherLumkins } from "./others.ts";

const noors = {
  model: Effect.succeedNone,
  words: Effect.never,
  sayInPrivate: () => Effect.void,
  askInPrivate: () => Effect.void,
  settleAsks: () => Effect.void,
};

it.live("waits for someone's Lumkin that is still starting, but not for ever", () =>
  Effect.gen(function* () {
    const { join } = yield* OtherLumkins;
    const waiting = yield* Effect.forkScoped(onceStarted("noor"));

    yield* TestClock.adjust("5 seconds");
    yield* join("noor", noors);
    yield* TestClock.adjust("1 second");
    expect(yield* Fiber.join(waiting)).toEqual(Option.some(noors));

    const inVain = yield* Effect.forkScoped(onceStarted("sam"));

    yield* TestClock.adjust("1 minute");
    expect(yield* Fiber.join(inVain)).toEqual(Option.none());
  }).pipe(Effect.scoped, Effect.provide([OtherLumkins.layerMemory, TestClock.layer()])),
);
