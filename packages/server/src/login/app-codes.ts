import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { Clock, Context, Duration, Effect, Layer, Option, Ref } from "effect";

const codeLasts = Duration.minutes(5);

interface Approved {
  readonly memberId: string;
  readonly challenge: string;
}

interface Issued extends Approved {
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
    readonly codeFor: (approved: Approved) => Effect.Effect<string>;
    readonly take: (code: string, verifier: string) => Effect.Effect<Option.Option<string>>;
  }
>()("lumkin/login/AppCodes") {
  static readonly layerMemory = Layer.effect(
    AppCodes,
    Effect.gen(function* () {
      const issued = yield* Ref.make<ReadonlyArray<Issued>>([]);

      return {
        codeFor: Effect.fnUntraced(function* (approved) {
          const now = yield* Clock.currentTimeMillis;
          const code = randomBytes(32).toString("base64url");

          yield* Ref.update(issued, (all) => [
            ...all.filter(({ expiresAt }) => expiresAt > now),
            { ...approved, code, expiresAt: now + Duration.toMillis(codeLasts) },
          ]);

          return code;
        }),
        take: Effect.fnUntraced(function* (code, verifier) {
          const now = yield* Clock.currentTimeMillis;
          const found = yield* Ref.modify(issued, (all) => [
            all.find((each) => each.code === code && each.expiresAt > now),
            all.filter((each) => each.code !== code),
          ]);

          return found !== undefined && answers(verifier, found.challenge)
            ? Option.some(found.memberId)
            : Option.none();
        }),
      };
    }),
  );
}
