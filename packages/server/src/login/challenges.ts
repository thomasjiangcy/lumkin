import { Clock, Context, Duration, Effect, Layer, Ref } from "effect";

export const challengeLasts = Duration.minutes(5);

const mostKept = 1000;

export class Challenges extends Context.Service<
  Challenges,
  {
    readonly keep: (challenge: string) => Effect.Effect<void>;
    readonly take: (challenge: string) => Effect.Effect<boolean>;
  }
>()("lumkin/login/Challenges") {
  static readonly layerMemory = Layer.effect(
    Challenges,
    Effect.gen(function* () {
      const kept = yield* Ref.make<ReadonlyMap<string, number>>(new Map());

      return {
        keep: (challenge) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Ref.update(
              kept,
              (previous) =>
                new Map([
                  ...[...previous].filter(([, expiresAt]) => expiresAt > now).slice(1 - mostKept),
                  [challenge, now + Duration.toMillis(challengeLasts)],
                ]),
            ),
          ),
        take: (challenge) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            Ref.modify(kept, (previous) => {
              const expiresAt = previous.get(challenge);
              const rest = new Map(previous);

              rest.delete(challenge);

              return [expiresAt !== undefined && expiresAt > now, rest];
            }),
          ),
      };
    }),
  );
}
