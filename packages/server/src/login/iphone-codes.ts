import { randomBytes } from "node:crypto";

import { Clock, Context, Duration, Effect, Layer, Option, Ref } from "effect";

const codeLasts = Duration.minutes(5);

interface Card {
  readonly memberId: string;
  readonly threadId: string;
  readonly toolCallId: string;
}

interface Issued {
  readonly code: string;
  readonly expiresAt: number;
  readonly card: Card;
}

export class IPhoneCodes extends Context.Service<
  IPhoneCodes,
  {
    readonly codeFor: (card: Card) => Effect.Effect<Issued>;
    readonly take: (code: string) => Effect.Effect<Option.Option<Card>>;
  }
>()("lumkin/login/IPhoneCodes") {
  static readonly layerMemory = Layer.effect(
    IPhoneCodes,
    Effect.gen(function* () {
      const issued = yield* Ref.make<ReadonlyArray<Issued>>([]);

      return {
        codeFor: Effect.fnUntraced(function* (card) {
          const now = yield* Clock.currentTimeMillis;
          const next = {
            code: randomBytes(32).toString("base64url"),
            expiresAt: now + Duration.toMillis(codeLasts),
            card,
          };

          yield* Ref.update(issued, (all) => [
            ...all.filter(
              ({ expiresAt, card: { memberId, toolCallId } }) =>
                expiresAt > now && !(memberId === card.memberId && toolCallId === card.toolCallId),
            ),
            next,
          ]);

          return next;
        }),
        take: Effect.fnUntraced(function* (code) {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(issued, (all) => [
            Option.fromUndefinedOr(
              all.find((each) => each.code === code && each.expiresAt > now)?.card,
            ),
            all.filter((each) => each.code !== code),
          ]);
        }),
      };
    }),
  );
}
