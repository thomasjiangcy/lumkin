import { Effect, Option } from "effect";

import { Telegram } from "#connections/telegram.ts";
import { isOperator } from "#control/members.ts";
import type { Sections } from "#prompt/sections.ts";
import { pairedBot } from "./pairing.ts";

const about = (text: string): Sections => [{ name: "Telegram", text }];

export const telegramSection = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return Option.match(yield* pairedBot, {
      onNone: () => [],
      onSome: ({ username }) =>
        about(`The owner can talk to you on Telegram, through the bot @${username}.`),
    });
  }

  return Option.match(yield* Effect.flatMap(Telegram, ({ bot }) => bot), {
    onNone: () => [],
    onSome: ({ username }) =>
      about(
        `The owner connected their Telegram bot, @${username}. Connecting "telegram" again replaces it, so only do that when they want a different bot.`,
      ),
  });
}).pipe(Effect.orDie);
