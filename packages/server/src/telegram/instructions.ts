import { Effect, Option } from "effect";

import { Telegram } from "#connections/telegram.ts";
import { isOperator } from "#control/members.ts";
import { pairedBot } from "./pairing.ts";

export const telegramInstructions = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return Option.match(yield* pairedBot, {
      onNone: () => "",
      onSome: ({ username }) =>
        `The owner can talk to you on Telegram, through the bot @${username}.`,
    });
  }

  return Option.match(yield* Effect.flatMap(Telegram, ({ bot }) => bot), {
    onNone: () => "",
    onSome: ({ username }) =>
      `The owner connected their Telegram bot, @${username}. Connecting "telegram" again replaces it, so only do that when they want a different bot.`,
  });
}).pipe(Effect.orDie);
