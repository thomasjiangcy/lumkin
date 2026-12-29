import { Context, Duration, Effect, Layer } from "effect";

import { publicUrl } from "#login/public-url.ts";
import { Channels, connectedNow } from "./channel.ts";

const longestWait = Duration.seconds(5);

export class NookSetups extends Context.Reference<{
  readonly isDone: (provider: string) => Effect.Effect<boolean>;
}>("lumkin/external/NookSetups", {
  defaultValue: () => ({ isDone: () => Effect.succeed(true) }),
}) {
  static readonly layer = Layer.effect(
    NookSetups,
    Effect.gen(function* () {
      const channels = yield* Channels;
      const { origin } = yield* publicUrl;

      return {
        isDone: (provider) =>
          Effect.gen(function* () {
            const channel = (yield* connectedNow(channels)).find(
              (each) => each.provider === provider,
            );

            return channel?.nookSetup === undefined || (yield* channel.nookSetup.isDone(origin));
          }).pipe(
            Effect.timeout(longestWait),
            Effect.catch((error) =>
              Effect.as(
                Effect.logWarning("Couldn't ask whether nooks open in groups", error),
                false,
              ),
            ),
          ),
      };
    }),
  );
}
