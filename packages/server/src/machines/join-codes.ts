import { randomBytes } from "node:crypto";

import { Clock, Context, Duration, Effect, Layer, Option, Ref } from "effect";

const codeLasts = Duration.minutes(10);
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const newCode = () => {
  const letters = Array.from(randomBytes(12), (byte) => alphabet.charAt(byte % alphabet.length));

  return [0, 4, 8].map((from) => letters.slice(from, from + 4).join("")).join("-");
};

const plain = (code: string) => code.toUpperCase().replaceAll("-", "");

export type Card = {
  readonly memberId: string;
  readonly threadId: string;
  readonly toolCallId: string;
};

type Issued = { readonly code: string; readonly expiresAt: number; readonly card: Card };

export class JoinCodes extends Context.Service<
  JoinCodes,
  {
    readonly codeFor: (card: Card) => Effect.Effect<Issued>;
    readonly cardWith: (code: string) => Effect.Effect<Option.Option<Card>>;
  }
>()("lumkin/machines/JoinCodes") {
  static readonly layerMemory = Layer.effect(
    JoinCodes,
    Effect.gen(function* () {
      const issued = yield* Ref.make<ReadonlyArray<Issued>>([]);

      return {
        codeFor: (card) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Ref.modify(issued, (all) => {
              const usable = all.filter(({ expiresAt }) => expiresAt > now);
              const known = usable.find(
                (each) =>
                  each.card.threadId === card.threadId && each.card.toolCallId === card.toolCallId,
              );
              const current = known ?? {
                code: newCode(),
                expiresAt: now + Duration.toMillis(codeLasts),
                card,
              };

              return [current, known === undefined ? [...usable, current] : usable];
            }),
          ),
        cardWith: (code) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Effect.map(Ref.get(issued), (all) =>
              Option.map(
                Option.fromUndefinedOr(
                  all.find((each) => plain(each.code) === plain(code) && each.expiresAt > now),
                ),
                ({ card }) => card,
              ),
            ),
          ),
      };
    }),
  );
}
