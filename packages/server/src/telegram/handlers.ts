import { Effect, Option, type Redacted } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import type { TelegramApp } from "@lumkin/api/connections/telegram.ts";
import { isOperator } from "#control/members.ts";
import { largeFilesAllowed, telegramConnected } from "#telegram/connector.ts";
import { newPairingLink, pairedBot } from "#telegram/pairing.ts";
import { Telegram } from "./telegram.ts";

const checkedApp = (
  telegram: typeof Telegram.Service,
  key: typeof TelegramApp.Type,
  token: Redacted.Redacted<string>,
) =>
  telegram.signInApp(key, token).pipe(
    Effect.catchTags({
      KeyRefused: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
      BotRefused: () => Effect.fail(new HttpApiError.BadRequest()),
      Unreachable: () =>
        Effect.andThen(
          Effect.logWarning("Couldn't ask Telegram about the app's key"),
          Effect.fail(new HttpApiError.ServiceUnavailable()),
        ),
    }),
  );

const turnedOffGroupPrivacy = (
  telegram: typeof Telegram.Service,
  token: Redacted.Redacted<string>,
) =>
  telegram.turnOffGroupPrivacy(token).pipe(
    Effect.as(true),
    Effect.catch(({ _tag }) =>
      Effect.as(Effect.logWarning(`Couldn't turn off the bot's Group Privacy: ${_tag}`), false),
    ),
  );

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
            largeFiles: Option.isSome(yield* Effect.orDie(telegram.app)),
            groupPrivacy:
              Option.exists(bot, ({ groupPrivacy = false }) => groupPrivacy) &&
              (yield* Effect.orDie(isOperator)),
          };
        }),
      )
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
          if (!(yield* Effect.orDie(isOperator))) {
            return yield* new HttpApiError.Forbidden();
          }
          const { username, ...before } = yield* telegram.aboutBot(payload.token).pipe(
            Effect.catchTags({
              TokenRefused: () => Effect.fail(new HttpApiError.BadRequest()),
              TelegramUnavailable: () =>
                Effect.andThen(
                  Effect.logWarning("Couldn't ask Telegram about the bot's token"),
                  Effect.fail(new HttpApiError.ServiceUnavailable()),
                ),
            }),
          );

          const app =
            payload.app === undefined
              ? undefined
              : yield* checkedApp(telegram, payload.app, payload.token);

          if (Option.isNone(yield* Effect.orDie(telegram.bot))) {
            yield* telegram
              .skipWaiting(payload.token)
              .pipe(
                Effect.catch(() =>
                  Effect.logWarning("Couldn't skip what was sent to the bot before it connected"),
                ),
              );
          }
          const groupPrivacy =
            before.groupPrivacy && !(yield* turnedOffGroupPrivacy(telegram, payload.token));

          yield* Effect.orDie(telegram.connect({ token: payload.token, username, groupPrivacy }));
          if (app !== undefined) {
            yield* Effect.orDie(telegram.saveApp(app));
            yield* Effect.orDie(largeFilesAllowed());
          }
          const paired = Option.isSome(yield* pairedBot);

          if (paired) {
            yield* Effect.orDie(telegramConnected(username, groupPrivacy));
          }

          return { username, paired, groupPrivacy };
        }),
      )
      .handle("allowLargeFiles", ({ payload }) =>
        Effect.gen(function* () {
          if (!(yield* Effect.orDie(isOperator))) {
            return yield* new HttpApiError.Forbidden();
          }
          const bot = yield* Effect.orDie(telegram.bot);

          if (Option.isNone(bot)) {
            return yield* new HttpApiError.NotFound();
          }
          const app = yield* checkedApp(telegram, payload, bot.value.token);

          yield* Effect.orDie(telegram.saveApp(app));
          yield* Effect.orDie(largeFilesAllowed());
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
