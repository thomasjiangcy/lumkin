import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { DeviceCodes } from "./device-codes.ts";

const card = { memberId: "ana", threadId: "main", toolCallId: "call" };

it.live("keeps a code for five minutes", () =>
  Effect.gen(function* () {
    const { codeFor, find, take } = yield* DeviceCodes;
    const first = yield* codeFor(card);
    const second = yield* codeFor({ ...card, toolCallId: "another" });

    yield* TestClock.adjust("4 minutes");
    expect(yield* find(first.code)).toEqual(Option.some(card));
    expect(yield* take(first.code)).toEqual(Option.some(card));
    expect(yield* find(first.code)).toEqual(Option.none());

    yield* TestClock.adjust("1 minute");
    expect(yield* find(second.code)).toEqual(Option.none());
    expect(yield* take(second.code)).toEqual(Option.none());
  }).pipe(Effect.provide([DeviceCodes.layerMemory, TestClock.layer()])),
);
