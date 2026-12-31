import { Context, Duration, Effect, Layer, Option, Ref, Schedule, type Scope } from "effect";

import type { DrawnAs } from "@lumkin/api/events.ts";
import type { Words } from "@lumkin/words/en.ts";
import { sayInPrivate } from "#external/in-private.ts";
import { Models } from "#model/models.ts";
import { ownersWords } from "#words.ts";
import { askInPrivate, settleAsks } from "./asking.ts";
import { Member } from "./member.ts";

type Lumkin = {
  readonly model: Context.Service.Shape<typeof Models>["current"];
  readonly words: Effect.Effect<Words>;
  readonly sayInPrivate: (
    key: string,
    provider: string,
    text: string,
    drawnAs: typeof DrawnAs.Type,
  ) => Effect.Effect<void>;
  readonly askInPrivate: (...asked: Parameters<typeof askInPrivate>) => Effect.Effect<void>;
  readonly settleAsks: (...settled: Parameters<typeof settleAsks>) => Effect.Effect<void>;
};

export class OtherLumkins extends Context.Reference<{
  readonly join: (memberId: string, lumkin: Lumkin) => Effect.Effect<void, never, Scope.Scope>;
  readonly find: (memberId: string) => Effect.Effect<Option.Option<Lumkin>>;
}>("lumkin/member/OtherLumkins", {
  defaultValue: () => ({ join: () => Effect.void, find: () => Effect.succeedNone }),
}) {
  static readonly layerMemory = Layer.effect(
    OtherLumkins,
    Effect.gen(function* () {
      const open = yield* Ref.make<ReadonlyMap<string, Lumkin>>(new Map());

      return {
        join: (memberId, lumkin) =>
          Effect.acquireRelease(
            Ref.update(open, (all) => new Map(all).set(memberId, lumkin)),
            () =>
              Ref.update(
                open,
                (all) =>
                  new Map([...all].filter(([id, each]) => id !== memberId || each !== lumkin)),
              ),
          ),
        find: (memberId) =>
          Effect.map(Ref.get(open), (all) => Option.fromUndefinedOr(all.get(memberId))),
      };
    }),
  );
}

const startsWithin = Duration.minutes(1);

export const onceStarted = Effect.fn("member.onceStarted")(function* (memberId: string) {
  const { find } = yield* OtherLumkins;

  return yield* find(memberId).pipe(
    Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("1 second") }),
    Effect.timeoutOption(startsWithin),
    Effect.map(Option.flatten),
  );
});

export const JoinOthers = Layer.effectDiscard(
  Effect.gen(function* () {
    const { join } = yield* OtherLumkins;
    const { id } = yield* Member;
    const { current } = yield* Models;
    const services = yield* Effect.context<
      | Effect.Services<typeof ownersWords>
      | Effect.Services<ReturnType<typeof sayInPrivate>>
      | Effect.Services<ReturnType<typeof askInPrivate>>
      | Effect.Services<ReturnType<typeof settleAsks>>
    >();

    yield* join(id, {
      model: current,
      words: Effect.provide(ownersWords, services),
      sayInPrivate: (...said) => Effect.provide(Effect.orDie(sayInPrivate(...said)), services),
      askInPrivate: (...asked) => Effect.provide(Effect.orDie(askInPrivate(...asked)), services),
      settleAsks: (...settled) => Effect.provide(Effect.orDie(settleAsks(...settled)), services),
    });
  }),
);
