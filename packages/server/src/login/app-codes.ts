import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { Clock, Context, Duration, Effect, Layer, Option, Ref } from "effect";

const codeLasts = Duration.minutes(5);

interface SignedInWith {
  readonly memberId: string;
  readonly passkeyId: string;
}

interface Approved extends SignedInWith {
  readonly challenge: string;
}

interface Issued {
  readonly code: string;
  readonly expiresAt: number;
}

const answers = (verifier: string, challenge: string) => {
  const expected = Buffer.from(challenge, "base64url");
  const actual = createHash("sha256").update(verifier).digest();

  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

export class AppCodes extends Context.Service<
  AppCodes,
  {
    readonly codeFor: (approved: Approved) => Effect.Effect<Issued>;
    readonly take: (code: string, verifier: string) => Effect.Effect<Option.Option<SignedInWith>>;
  }
>()("lumkin/login/AppCodes") {
  static readonly layerMemory = Layer.effect(
    AppCodes,
    Effect.gen(function* () {
      const issued = yield* Ref.make<ReadonlyArray<Issued & Approved>>([]);

      return {
        codeFor: Effect.fnUntraced(function* (approved) {
          const now = yield* Clock.currentTimeMillis;
          const code = randomBytes(32).toString("base64url");
          const expiresAt = now + Duration.toMillis(codeLasts);

          yield* Ref.update(issued, (all) => [
            ...all.filter((each) => each.expiresAt > now),
            { ...approved, code, expiresAt },
          ]);

          return { code, expiresAt };
        }),
        take: Effect.fnUntraced(function* (code, verifier) {
          const now = yield* Clock.currentTimeMillis;
          const found = yield* Ref.modify(issued, (all) => [
            all.find((each) => each.code === code && each.expiresAt > now),
            all.filter((each) => each.code !== code),
          ]);

          return found !== undefined && answers(verifier, found.challenge)
            ? Option.some({ memberId: found.memberId, passkeyId: found.passkeyId })
            : Option.none();
        }),
      };
    }),
  );
}
