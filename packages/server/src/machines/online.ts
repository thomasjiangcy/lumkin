import { Context, Deferred, Effect, Layer, Option, Ref, type Scope } from "effect";

import type { Ending } from "./calls.ts";

export class Online extends Context.Service<
  Online,
  {
    readonly ids: Effect.Effect<ReadonlySet<string>>;
    readonly enter: (id: string) => Effect.Effect<Effect.Effect<Ending>, never, Scope.Scope>;
    readonly end: (id: string) => Effect.Effect<void>;
  }
>()("lumkin/machines/Online") {
  static readonly layerMemory = Layer.effect(
    Online,
    Effect.gen(function* () {
      const online = yield* Ref.make<ReadonlyMap<string, Deferred.Deferred<Ending>>>(new Map());
      const tell = (machine: Option.Option<Deferred.Deferred<Ending>>, ending: Ending) =>
        Option.match(machine, {
          onNone: () => Effect.void,
          onSome: (ended) => Effect.asVoid(Deferred.succeed(ended, ending)),
        });

      return {
        ids: Effect.map(Ref.get(online), (all) => new Set(all.keys())),
        enter: (id) =>
          Effect.acquireRelease(
            Effect.gen(function* () {
              const ended = yield* Deferred.make<Ending>();
              const before = yield* Ref.modify(online, (all) => [
                Option.fromUndefinedOr(all.get(id)),
                new Map(all).set(id, ended),
              ]);

              yield* tell(before, "replaced");

              return ended;
            }),
            (ended) =>
              Ref.update(online, (all) =>
                all.get(id) === ended ? new Map([...all].filter(([each]) => each !== id)) : all,
              ),
          ).pipe(Effect.map(Deferred.await)),
        end: (id) =>
          Effect.flatMap(Ref.get(online), (all) =>
            tell(Option.fromUndefinedOr(all.get(id)), "removed"),
          ),
      };
    }),
  );
}
