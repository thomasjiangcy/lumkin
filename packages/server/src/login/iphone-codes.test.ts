import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { IPhoneCodes } from "./iphone-codes.ts";

const card = { memberId: "ana", threadId: "main", toolCallId: "call" };

it.live("keeps a code for five minutes", () =>
  Effect.gen(function* () {
    const { codeFor, take } = yield* IPhoneCodes;
    const first = yield* codeFor(card);
    const second = yield* codeFor({ ...card, toolCallId: "another" });

    yield* TestClock.adjust("4 minutes");
    expect(yield* take(first.code)).toEqual(Option.some(card));

    yield* TestClock.adjust("1 minute");
    expect(yield* take(second.code)).toEqual(Option.none());
  }).pipe(Effect.provide([IPhoneCodes.layerMemory, TestClock.layer()])),
);
