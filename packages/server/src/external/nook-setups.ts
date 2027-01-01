import { Clock, Context, Duration, Effect, Layer, Option, Stream } from "effect";

import { publicUrl } from "#login/public-url.ts";
import { type Channel, Channels, connectedNow } from "./channel.ts";

const longestWait = Duration.seconds(5);
const keptFor = Duration.toMillis("1 minute");

interface Known {
  readonly isDone: boolean;
  readonly askedAt: number;
}

export class NookSetups extends Context.Reference<{
  readonly isDone: (provider: string) => Effect.Effect<boolean>;
  readonly isKnownMissing: (provider: string) => Effect.Effect<boolean>;
}>("lumkin/external/NookSetups", {
  defaultValue: () => ({
    isDone: () => Effect.succeed(true),
    isKnownMissing: () => Effect.succeed(false),
  }),
}) {
  static readonly layer = Layer.effect(
    NookSetups,
    Effect.gen(function* () {
      const channels = yield* Channels;
      const { origin } = yield* publicUrl;
      const scope = yield* Effect.scope;
      const known = new Map<string, Known>();

      const ask = Effect.fnUntraced(
        function* ({ provider, nookSetup }: Channel) {
          const isDone = nookSetup === undefined || (yield* nookSetup.isDone(origin));

          known.set(provider, { isDone, askedAt: yield* Clock.currentTimeMillis });
          return isDone;
        },
        Effect.timeout(longestWait),
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("Couldn't ask whether nooks open in groups", error), false),
        ),
      );

      const isDone = Effect.fnUntraced(function* (provider: string) {
        const channel = (yield* connectedNow(channels)).find((each) => each.provider === provider);

        if (channel === undefined) {
          known.delete(provider);
          return true;
        }
        return yield* ask(channel);
      });

      yield* Effect.forEach(channels, (channel) =>
        channel.pipe(
          Stream.runForEach(
            Option.match({ onNone: () => Effect.void, onSome: (connected) => ask(connected) }),
          ),
          Effect.forkIn(scope),
        ),
      );

      return {
        isDone,
        isKnownMissing: Effect.fnUntraced(function* (provider: string) {
          const last = known.get(provider);
          const now = yield* Clock.currentTimeMillis;

          if (last === undefined || now - last.askedAt > keptFor) {
            yield* Effect.forkIn(isDone(provider), scope);
          }
          return last?.isDone === false;
        }),
      };
    }),
  );
}
