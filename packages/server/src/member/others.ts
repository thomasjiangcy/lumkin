import { Context, Effect, Layer, Option, Ref, type Scope } from "effect";
import type { SqlClient } from "effect/sql";

import type { Words } from "@lumkin/words/en.ts";
import { Models } from "#model/models.ts";
import { ownersWords } from "#words.ts";
import { Member } from "./member.ts";

type Lumkin = {
  readonly model: Context.Service.Shape<typeof Models>["current"];
  readonly words: Effect.Effect<Words>;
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

export const JoinOthers = Layer.effectDiscard(
  Effect.gen(function* () {
    const { join } = yield* OtherLumkins;
    const { id } = yield* Member;
    const { current } = yield* Models;
    const services = yield* Effect.context<SqlClient.SqlClient>();

    yield* join(id, { model: current, words: Effect.provide(ownersWords, services) });
  }),
);
