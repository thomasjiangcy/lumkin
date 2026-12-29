import { Duration, Effect, Option, Redacted, Stream } from "effect";

import { type Bot, Telegram } from "#telegram/telegram.ts";
import type { Channel, Connection } from "#external/channel.ts";
import { arrivedIn } from "./arrived.ts";
import { connectedResult } from "./connector.ts";
import { source, throughBotOnly } from "./files.ts";
import { readMessage } from "./message.ts";
import { nookSetupFor } from "./nook-setup.ts";
import { sendingThrough } from "./sending.ts";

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
  ...sendingThrough(telegram, bot),
  nookSetup: nookSetupFor(telegram, bot),
});

const isSameBot = (a: Option.Option<Bot>, b: Option.Option<Bot>) =>
  Option.isNone(a) || Option.isNone(b)
    ? Option.isNone(a) && Option.isNone(b)
    : Redacted.value(a.value.token) === Redacted.value(b.value.token) &&
      a.value.username === b.value.username;

export const telegramChannel: Effect.Effect<Connection, never, Telegram> = Effect.map(
  Telegram,
  (telegram) =>
    telegram.changes.pipe(
      Stream.mapEffect(() => Effect.orDie(telegram.bot)),
      Stream.map(Option.filter(({ refused }) => !refused)),
      Stream.changesWith(isSameBot),
      Stream.map(Option.map((bot) => channelThrough(telegram, bot))),
    ),
);
