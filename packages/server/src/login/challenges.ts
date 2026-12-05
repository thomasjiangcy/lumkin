import { Clock, Context, Duration, Effect, Layer, Ref } from "effect";

/** How long a browser has to answer a challenge. */
export const challengeLasts = Duration.minutes(5);

// Anyone can ask to sign in, so past this the oldest are forgotten, to keep memory bounded.
const mostKept = 1000;

/**
 * The random values a browser's passkey signs, so that an old answer can't be sent again. Kept in
 * memory, since there is one process, so after a restart the browser starts over.
 */
export class Challenges extends Context.Service<
  Challenges,
  {
    readonly keep: (challenge: string) => Effect.Effect<void>;
    /** Whether `challenge` was kept and hasn't expired. Each one can be taken once. */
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
            // Forgets the expired ones, so that challenges never answered don't pile up.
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
