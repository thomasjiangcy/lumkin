import { Duration, Effect, Option, Stream } from "effect";

import { type Bot, Telegram } from "#connections/telegram.ts";
import { type Channel, ChannelFailed, type Connection } from "#external/channel.ts";
import { arrivedIn } from "./arrived.ts";
import { connectedResult } from "./connector.ts";
import { source, throughBotOnly } from "./files.ts";
import { readMessage } from "./message.ts";

const pollFor = (telegram: typeof Telegram.Service, bot: Bot): Channel["listen"] =>
  Effect.fn("telegram.poll")(function* (take) {
    let offset: number | undefined;

    while (true) {
      const updates = yield* telegram.updates(bot.token, offset).pipe(
        Effect.catchTags({
          TelegramUnavailable: ({ retryAfter }) =>
            Effect.as(Effect.sleep(retryAfter ?? Duration.seconds(5)), []),
          TokenRefused: () =>
            Effect.andThen(Effect.orDie(telegram.refused(bot.token)), Effect.never),
        }),
      );
      const last = updates.at(-1);

      if (last !== undefined) {
        yield* take(updates.flatMap((update) => Option.toArray(arrivedIn(bot.username, update))));
        offset = last.update_id + 1;
      }
    }
  });

const failed = Effect.mapError(() => new ChannelFailed());

export const channelThrough = (telegram: typeof Telegram.Service, bot: Bot): Channel => ({
  provider: source,
  name: "Telegram",
  handle: `@${bot.username}`,
  connection: {
    connected: { kind: "telegram", account: bot.username },
    result: connectedResult(bot.username),
  },
  listen: pollFor(telegram, bot),
  read: (payload) => readMessage(bot.username, payload),
  download: ({ ref, size }) => throughBotOnly(telegram, ref, size),
  reply: (chat, text) => failed(Effect.asVoid(telegram.sendMessage(bot.token, Number(chat), text))),
  acknowledge: (press, text) => failed(telegram.answerButton(bot.token, press, text)),
  leave: (chat) => failed(telegram.leaveChat(bot.token, Number(chat))),
});

export const telegramChannel: Effect.Effect<Connection, never, Telegram> = Effect.map(
  Telegram,
  (telegram) =>
    telegram.changes.pipe(
      Stream.mapEffect(() => Effect.orDie(telegram.bot)),
      Stream.map((bot) =>
        Option.map(
          Option.filter(bot, ({ refused }) => !refused),
          (bot) => channelThrough(telegram, bot),
        ),
      ),
    ),
);
