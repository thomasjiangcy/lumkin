import { Duration, Effect, Option, Schedule } from "effect";

import {
  type Bot,
  type Card,
  type MessageRefused,
  type Telegram,
  type TelegramUnavailable,
  type TokenRefused,
} from "#connections/telegram.ts";
import type { Card as Shown } from "#external/card.ts";
import { setBlocked } from "#external/threads.ts";
import { drawn, drawnWithoutLinks } from "./drawn.ts";

const provider = "telegram";

const backoff = Schedule.min([
  Schedule.exponential(Duration.seconds(1), 2),
  Schedule.spaced(Duration.minutes(5)),
]);

type Failure = TokenRefused | TelegramUnavailable | MessageRefused;

export const persist = <A, R>(
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  effect: Effect.Effect<A, Failure, R>,
) =>
  effect.pipe(
    Effect.tapError((error) =>
      error._tag === "TelegramUnavailable" || (error._tag === "MessageRefused" && !error.chatGone)
        ? Effect.andThen(
            Effect.logWarning("Couldn't send to Telegram, so Lumkin will try again"),
            error._tag === "TelegramUnavailable" && error.retryAfter !== undefined
              ? Effect.sleep(error.retryAfter)
              : Effect.void,
          )
        : Effect.void,
    ),
    Effect.retry({
      schedule: backoff,
      while: (error) =>
        error._tag === "TelegramUnavailable" ||
        (error._tag === "MessageRefused" && !error.chatGone),
    }),
    Effect.map(Option.some),
    Effect.catchTags({
      TokenRefused: () => Effect.as(Effect.orDie(telegram.refused(bot.token)), Option.none<A>()),
      TelegramUnavailable: () => Effect.succeedNone,
      MessageRefused: () =>
        Effect.as(
          Effect.andThen(
            Effect.logWarning(
              "The bot can't message this chat anymore, so Lumkin stopped sending replies there",
            ),
            setBlocked(provider, String(chatId), true),
          ),
          Option.none<A>(),
        ),
    }),
  );

export const sendFirst = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  card: Card,
  ...instead: ReadonlyArray<Card>
): Effect.Effect<{ messageId: number; card: Card }, Failure> =>
  telegram.sendCard(bot.token, card).pipe(
    Effect.map((messageId) => ({ messageId, card })),
    Effect.catchTag("MessageRefused", (refused) => {
      const [next, ...rest] = instead;

      return refused.chatGone || next === undefined
        ? Effect.fail(refused)
        : sendFirst(telegram, bot, next, ...rest);
    }),
  );

export const sendLinked = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  chatId: number,
  card: Card,
  ...instead: ReadonlyArray<Card>
) => persist(telegram, bot, chatId, sendFirst(telegram, bot, card, ...instead));

export const editFirst = (
  telegram: typeof Telegram.Service,
  bot: Bot,
  messageId: number,
  card: Card,
  ...instead: ReadonlyArray<Card>
): Effect.Effect<Card, Failure> =>
  Effect.as(telegram.editCard(bot.token, messageId, card), card).pipe(
    Effect.catchTag("MessageRefused", (refused) => {
      const [next, ...rest] = instead;

      return refused.chatGone
        ? Effect.fail(refused)
        : next === undefined
          ? Effect.succeed(card)
          : editFirst(telegram, bot, messageId, next, ...rest);
    }),
  );

export const waysToDraw = (chatId: number, card: Shown) =>
  [drawn(chatId, card), drawnWithoutLinks(chatId, card)] as const;
