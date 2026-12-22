import { Context, Deferred, Effect, Layer, Option, Ref, type Scope } from "effect";

export class Online extends Context.Service<
  Online,
  {
    readonly enter: (id: number) => Effect.Effect<Effect.Effect<void>, never, Scope.Scope>;
  }
>()("lumkin/machines/Online") {
  static readonly layerMemory = Layer.effect(
    Online,
    Effect.gen(function* () {
      const online = yield* Ref.make<ReadonlyMap<number, Deferred.Deferred<void>>>(new Map());

      return {
        enter: (id) =>
          Effect.acquireRelease(
            Effect.gen(function* () {
              const replaced = yield* Deferred.make<void>();
              const before = yield* Ref.modify(online, (all) => [
                Option.fromUndefinedOr(all.get(id)),
                new Map(all).set(id, replaced),
              ]);

              if (Option.isSome(before)) {
                yield* Deferred.succeed(before.value, undefined);
              }

              return replaced;
            }),
            (replaced) =>
              Ref.update(online, (all) =>
                all.get(id) === replaced ? new Map([...all].filter(([each]) => each !== id)) : all,
              ),
          ).pipe(Effect.map(Deferred.await)),
      };
    }),
  );
}
