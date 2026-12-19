import { Effect, Option } from "effect";

import { Telegram } from "#connections/telegram.ts";

export const telegramInstructions = Effect.flatMap(Telegram, ({ bot }) => Effect.orDie(bot)).pipe(
  Effect.map(
    Option.match({
      onNone: () => "",
      onSome: ({ username }) =>
        `The owner connected their Telegram bot, @${username}. Connecting "telegram" again replaces it, so only do that when they want a different bot.`,
    }),
  ),
);
