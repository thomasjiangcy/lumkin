import { Effect, Option } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { Telegram } from "#connections/telegram.ts";
import { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { Member } from "#member/member.ts";
import type { Sections } from "#prompt/sections.ts";
import { pairedBot } from "./pairing.ts";

const section = (text: string): Sections => [{ name: "Telegram", text }];

const instructions = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return Option.match(yield* pairedBot, {
      onNone: () => [],
      onSome: ({ username }) =>
        section(`The owner can talk to you on Telegram, through the bot @${username}.`),
    });
  }

  return Option.match(yield* Effect.flatMap(Telegram, ({ bot }) => bot), {
    onNone: () => [],
    onSome: ({ username }) =>
      section(
        `The owner connected their Telegram bot, @${username}. Connecting "telegram" again replaces it, so only do that when they want a different bot.`,
      ),
  });
}).pipe(Effect.orDie);

const blockedReason = Effect.gen(function* () {
  if (yield* isOperator) {
    return Option.none();
  }
  const paired = yield* pairedBot;

  if (Option.isSome(paired)) {
    return Option.some(
      `The owner already talks to you on Telegram, at https://t.me/${paired.value.username}.`,
    );
  }
  const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);

  return Option.exists(bot, ({ refused }) => !refused)
    ? Option.none()
    : Option.some(
        "There's no working Telegram bot here. Only the person who runs this Lumkin can connect one.",
      );
}).pipe(Effect.orDie);

export const telegramConnector = Effect.map(
  Effect.context<Telegram | Control | Member>(),
  (context): Connector => ({
    name: "telegram",
    about: '"telegram" is for talking to you on Telegram.',
    blockedReason: Effect.provide(blockedReason, context),
    instructions: Effect.provide(instructions, context),
  }),
);
