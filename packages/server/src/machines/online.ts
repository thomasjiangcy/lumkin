import { Context, Deferred, Effect, Layer, Option, Ref, type Scope } from "effect";

import type { Ending, MachineCalls } from "./calls.ts";

type Session = {
  readonly ended: Deferred.Deferred<Ending>;
  readonly calls: MachineCalls;
};

export class Online extends Context.Service<
  Online,
  {
    readonly ids: Effect.Effect<ReadonlySet<string>>;
    readonly callsTo: (id: string) => Effect.Effect<Option.Option<MachineCalls>>;
    readonly enter: (
      id: string,
      calls: MachineCalls,
    ) => Effect.Effect<Effect.Effect<Ending>, never, Scope.Scope>;
    readonly end: (id: string) => Effect.Effect<void>;
  }
>()("lumkin/machines/Online") {
  static readonly layerMemory = Layer.effect(
    Online,
    Effect.gen(function* () {
      const online = yield* Ref.make<ReadonlyMap<string, Session>>(new Map());
      const tell = (machine: Option.Option<Session>, ending: Ending) =>
        Option.match(machine, {
          onNone: () => Effect.void,
          onSome: ({ ended }) => Effect.asVoid(Deferred.succeed(ended, ending)),
        });

      return {
        ids: Effect.map(Ref.get(online), (all) => new Set(all.keys())),
        callsTo: (id) =>
          Effect.map(Ref.get(online), (all) =>
            Option.map(Option.fromUndefinedOr(all.get(id)), ({ calls }) => calls),
          ),
        enter: (id, calls) =>
          Effect.acquireRelease(
            Effect.gen(function* () {
              const ended = yield* Deferred.make<Ending>();
              const before = yield* Ref.modify(online, (all) => [
                Option.fromUndefinedOr(all.get(id)),
                new Map(all).set(id, { ended, calls }),
              ]);

              yield* tell(before, "replaced");

              return ended;
            }),
            (ended) =>
              Ref.update(online, (all) =>
                all.get(id)?.ended === ended
                  ? new Map([...all].filter(([each]) => each !== id))
                  : all,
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
