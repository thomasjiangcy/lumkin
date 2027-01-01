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

export class DeviceCodes extends Context.Service<
  DeviceCodes,
  {
    readonly codeFor: (card: Card) => Effect.Effect<Issued>;
    readonly find: (code: string) => Effect.Effect<Option.Option<Card>>;
    readonly take: (code: string) => Effect.Effect<Option.Option<Card>>;
  }
>()("lumkin/login/DeviceCodes") {
  static readonly layerMemory = Layer.effect(
    DeviceCodes,
    Effect.gen(function* () {
      const issued = yield* Ref.make<ReadonlyArray<Issued>>([]);
      const cardWith = (all: ReadonlyArray<Issued>, code: string, now: number) =>
        Option.fromUndefinedOr(
          all.find((each) => each.code === code && each.expiresAt > now)?.card,
        );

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
        find: (code) =>
          Effect.zipWith(Ref.get(issued), Clock.currentTimeMillis, (all, now) =>
            cardWith(all, code, now),
          ),
        take: Effect.fnUntraced(function* (code) {
          const now = yield* Clock.currentTimeMillis;

          return yield* Ref.modify(issued, (all) => [
            cardWith(all, code, now),
            all.filter((each) => each.code !== code),
          ]);
        }),
      };
    }),
  );
}
