import { createHash } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { TestClock } from "effect/testing";

import { AppCodes } from "./app-codes.ts";

const verifier = "a-secret-the-app-keeps";
const challenge = createHash("sha256").update(verifier).digest("base64url");
const ana = { memberId: "ana", passkeyId: "her-passkey" };
const approved = { ...ana, challenge };

it.live("keeps a code for five minutes", () =>
  Effect.gen(function* () {
    const { codeFor, take } = yield* AppCodes;
    const first = yield* codeFor(approved);
    const second = yield* codeFor(approved);

    expect(first.expiresAt).toBe(5 * 60 * 1000);
    yield* TestClock.adjust("4 minutes");
    expect(yield* take(first.code, verifier)).toEqual(Option.some(ana));

    yield* TestClock.adjust("1 minute");
    expect(yield* take(second.code, verifier)).toEqual(Option.none());
  }).pipe(Effect.provide([AppCodes.layerMemory, TestClock.layer()])),
);

it.live("takes a code once, whether or not the secret was right", () =>
  Effect.gen(function* () {
    const { codeFor, take } = yield* AppCodes;
    const used = yield* codeFor(approved);
    const guessed = yield* codeFor(approved);

    expect(yield* take(used.code, verifier)).toEqual(Option.some(ana));
    expect(yield* take(used.code, verifier)).toEqual(Option.none());
    expect(yield* take(guessed.code, "another-secret")).toEqual(Option.none());
    expect(yield* take(guessed.code, verifier)).toEqual(Option.none());
  }).pipe(Effect.provide(AppCodes.layerMemory)),
);
