import { Duration, Effect, Layer, Option, Stream } from "effect";
import type { SqlClient } from "effect/sql";

import { type Bot, Telegram, type Update } from "#connections/telegram.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { pair } from "./pairing.ts";

export const pairedWords =
  "Hi, it's Lumkin. You're paired, so I'll know it's you here. I can't read messages here yet.";

export const expiredWords = "That link has expired. Open the new one from Lumkin's page.";

export const telegramConnected = Effect.fn("telegram.connected")(function* (username: string) {
  const waited = yield* connectedAsks("telegram", username);
  const { send } = yield* Updates;

  yield* send({ type: "connections-changed" });
  if (waited.length > 0) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* Effect.forEach(waited, threadChanged, { discard: true });
  }
});

export const answer = Effect.fn("telegram.answer")(function* (username: string, update: Update) {
  const message = update.message;
  const start = message?.text === undefined ? null : /^\/start (\S+)$/.exec(message.text);
  const code = start?.[1];

  if (
    message === undefined ||
    message.chat.type !== "private" ||
    message.from === undefined ||
    code === undefined
  ) {
    return Option.none();
  }
  const result = yield* pair(code, { id: message.from.id, name: message.from.first_name });

  if (result === "unknown") {
    return Option.none();
  }
  if (result === "paired") {
    yield* telegramConnected(username);
  }

  return Option.some({
    chatId: message.chat.id,
    text: result === "paired" ? pairedWords : expiredWords,
  });
});

const poll = Effect.fn("telegram.poll")(function* (telegram: typeof Telegram.Service, bot: Bot) {
  let offset: number | undefined;

  while (true) {
    const updates = yield* telegram.updates(bot.token, offset).pipe(
      Effect.catchTags({
        TelegramUnavailable: ({ retryAfter }) =>
          Effect.as(Effect.sleep(retryAfter ?? Duration.seconds(5)), []),
        TokenRefused: () =>
          Effect.andThen(
            Effect.logWarning("Telegram turned down the bot's token, so Lumkin stopped listening"),
            Effect.never,
          ),
      }),
    );

    for (const update of updates) {
      const reply = yield* answer(bot.username, update).pipe(
        Effect.catchCause((cause) =>
          Effect.as(Effect.logWarning("Couldn't handle a Telegram update", cause), Option.none()),
        ),
      );

      if (Option.isSome(reply)) {
        yield* telegram
          .sendMessage(bot.token, reply.value.chatId, reply.value.text)
          .pipe(Effect.catch(() => Effect.logWarning("Couldn't reply on Telegram")));
      }
      offset = update.update_id + 1;
    }
  }
});

export const Polling = Layer.effectDiscard(
  Effect.gen(function* () {
    const telegram = yield* Telegram;
    const context = yield* Effect.context<SqlClient.SqlClient | Wakeup | Updates>();

    yield* telegram.changes.pipe(
      Stream.switchMap(() =>
        Stream.fromEffect(
          telegram.bot.pipe(
            Effect.orDie,
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.never,
                onSome: (bot) => poll(telegram, bot),
              }),
            ),
          ),
        ),
      ),
      Stream.runDrain,
      Effect.provide(context),
      Effect.forkScoped,
    );
  }),
);
