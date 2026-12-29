import { Cache, Context, Duration, Effect, Layer, Option, Stream } from "effect";

import { Channels } from "./channel.ts";

export type GroupChat = { readonly provider: string; readonly externalId: string };

const keptFor = Duration.minutes(1);
const longestWait = Duration.seconds(2);

export class GroupMembers extends Context.Reference<{
  readonly has: (group: GroupChat, account: string) => Effect.Effect<boolean>;
}>("lumkin/external/GroupMembers", {
  defaultValue: () => ({ has: () => Effect.succeed(false) }),
}) {
  static readonly layer = Layer.effect(
    GroupMembers,
    Effect.gen(function* () {
      const channels = yield* Channels;
      const connected = Effect.map(Effect.forEach(channels, Stream.runHead), (all) =>
        all.flatMap((each) => Option.toArray(Option.flatten(each))),
      );
      const asked = yield* Cache.make({
        capacity: 1000,
        timeToLive: keptFor,
        lookup: (key: string) =>
          Effect.gen(function* () {
            const [provider = "", group = "", account = ""] = key.split(" ");
            const channel = (yield* connected).find((each) => each.provider === provider);

            return channel === undefined ? false : yield* channel.isInGroup(group, account);
          }).pipe(
            Effect.timeout(longestWait),
            Effect.catch((error) =>
              Effect.as(Effect.logWarning("Couldn't ask who is in a group", error), false),
            ),
          ),
      });

      return {
        has: ({ provider, externalId }, account) =>
          Cache.get(asked, `${provider} ${externalId} ${account}`),
      };
    }),
  );
}
