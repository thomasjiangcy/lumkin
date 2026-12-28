import { Cache, Duration, Effect, Layer, Option } from "effect";

import { Telegram } from "#connections/telegram.ts";
import { GroupMembers } from "#external/group-members.ts";

const provider = "telegram";
const keptFor = Duration.minutes(1);
const longestWait = Duration.seconds(2);

export const TelegramGroupMembers = Layer.effect(
  GroupMembers,
  Effect.gen(function* () {
    const telegram = yield* Telegram;
    const asked = yield* Cache.make({
      capacity: 1000,
      timeToLive: keptFor,
      lookup: (key: string) =>
        Effect.gen(function* () {
          const [chat, account] = key.split(" ").map(Number);
          const bot = yield* telegram.bot;

          return Option.isSome(bot) && chat !== undefined && account !== undefined
            ? yield* telegram.isInGroup(bot.value.token, chat, account)
            : false;
        }).pipe(
          Effect.timeout(longestWait),
          Effect.catch((error) =>
            Effect.as(Effect.logWarning("Couldn't ask who is in a group", error), false),
          ),
        ),
    });

    return {
      has: (group, account) =>
        group.provider === provider
          ? Cache.get(asked, `${group.externalId} ${account}`)
          : Effect.succeed(false),
    };
  }),
);
