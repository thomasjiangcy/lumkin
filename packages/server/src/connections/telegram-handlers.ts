import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { newPairingLink } from "#telegram/pairing.ts";
import { telegramConnected } from "#telegram/polling.ts";
import { Updates } from "#updates.ts";
import { Telegram } from "./telegram.ts";

export const TelegramHandlers = HttpApiBuilder.group(
  LumkinApi,
  "telegram",
  Effect.fn(function* (handlers) {
    const telegram = yield* Telegram;
    const { send } = yield* Updates;

    return handlers
      .handle("status", () =>
        Effect.map(
          Effect.orDie(telegram.bot),
          Option.match({
            onNone: () => ({ bot: null, paired: false }),
            onSome: ({ username, started }) => ({ bot: username, paired: started }),
          }),
        ),
      )
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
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
          const paired = yield* Effect.orDie(telegram.connect({ token: payload.token, username }));

          if (paired) {
            yield* Effect.orDie(telegramConnected(username));
          } else {
            yield* send({ type: "connections-changed" });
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
