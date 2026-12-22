import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import { telegramConnected } from "#telegram/inbox.ts";
import { newPairingLink, pairedBot } from "#telegram/pairing.ts";
import { Telegram } from "./telegram.ts";

export const TelegramHandlers = HttpApiBuilder.group(
  MemberApi,
  "telegram",
  Effect.fn(function* (handlers) {
    const telegram = yield* Telegram;

    return handlers
      .handle("status", () =>
        Effect.gen(function* () {
          const bot = yield* Effect.orDie(telegram.bot);

          return {
            bot: Option.match(bot, { onNone: () => null, onSome: ({ username }) => username }),
            paired: Option.isSome(yield* pairedBot),
          };
        }),
      )
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
          if (!(yield* Effect.orDie(isOperator))) {
            return yield* new HttpApiError.Forbidden();
          }
          const username = yield* telegram.botUsername(payload.token).pipe(
            Effect.catchTags({
              TokenRefused: () => Effect.fail(new HttpApiError.BadRequest()),
              TelegramUnavailable: () =>
                Effect.andThen(
                  Effect.logWarning("Couldn't ask Telegram about the bot's token"),
                  Effect.fail(new HttpApiError.ServiceUnavailable()),
                ),
            }),
          );

          if (Option.isNone(yield* Effect.orDie(telegram.bot))) {
            yield* telegram
              .skipWaiting(payload.token)
              .pipe(
                Effect.catch(() =>
                  Effect.logWarning("Couldn't skip what was sent to the bot before it connected"),
                ),
              );
          }
          yield* Effect.orDie(telegram.connect({ token: payload.token, username }));
          const paired = Option.isSome(yield* pairedBot);

          if (paired) {
            yield* Effect.orDie(telegramConnected(username));
          }

          return { paired };
        }),
      )
      .handle("pair", () =>
        Effect.flatMap(Effect.orDie(telegram.bot), (bot) =>
          Option.isNone(bot)
            ? Effect.fail(new HttpApiError.NotFound())
            : Effect.orDie(newPairingLink(bot.value.username)),
        ),
      );
  }),
);
