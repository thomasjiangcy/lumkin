import { randomBytes } from "node:crypto";

import { Clock, Context, Duration, Effect, Layer, Ref } from "effect";

const codeLasts = Duration.minutes(10);
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const newCode = () => {
  const letters = Array.from(randomBytes(12), (byte) => alphabet.charAt(byte % alphabet.length));

  return [0, 4, 8].map((from) => letters.slice(from, from + 4).join("")).join("-");
};

const plain = (code: string) => code.toUpperCase().replaceAll("-", "");

export class JoinCodes extends Context.Service<
  JoinCodes,
  {
    readonly issue: Effect.Effect<{ readonly code: string; readonly expiresAt: number }>;
    readonly isUsable: (code: string) => Effect.Effect<boolean>;
    readonly take: (code: string) => Effect.Effect<boolean>;
  }
>()("lumkin/machines/JoinCodes") {
  static readonly layerMemory = Layer.effect(
    JoinCodes,
    Effect.gen(function* () {
      const issued = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
      const usable = Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Ref.updateAndGet(
          issued,
          (all) => new Map([...all].filter(([, expiresAt]) => expiresAt > now)),
        ),
      );

      return {
        issue: Effect.gen(function* () {
          const code = newCode();
          const expiresAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(codeLasts);

          yield* usable;
          yield* Ref.update(issued, (all) => new Map(all).set(plain(code), expiresAt));

          return { code, expiresAt };
        }),
        isUsable: (code) => Effect.map(usable, (all) => all.has(plain(code))),
        take: (code) =>
          Effect.andThen(
            usable,
            Ref.modify(issued, (all) => [
              all.has(plain(code)),
              new Map([...all].filter(([each]) => each !== plain(code))),
            ]),
          ),
      };
    }),
  );
}
