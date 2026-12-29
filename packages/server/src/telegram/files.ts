import { Effect, Option, Schema, Stream } from "effect";

import type { Origin } from "@lumkin/api/content.ts";
import { type Bot, Telegram, TelegramUnavailable } from "#connections/telegram.ts";
import {
  downloadTime,
  type FileSource,
  SourceGone,
  SourceNeedsSetup,
  SourceUnavailable,
} from "#files/sources.ts";

export const Ref = Schema.Struct({
  chat: Schema.Int,
  message: Schema.Int,
  file: Schema.String,
});

export const source = "telegram";

export const largestForBots = 20 * 1024 ** 2;

const whereItIs = Effect.fnUntraced(function* (
  telegram: typeof Telegram.Service,
  ref: Origin["ref"],
) {
  const sent = yield* Schema.decodeUnknownEffect(Ref)(ref).pipe(
    Effect.mapError(() => new SourceGone()),
  );
  const bot = yield* telegram.bot.pipe(Effect.orElseSucceed(() => Option.none<Bot>()));

  return Option.isNone(bot) ? yield* new SourceUnavailable() : { token: bot.value.token, ...sent };
});

type Found = Effect.Success<ReturnType<typeof whereItIs>>;

const throughBot = (telegram: typeof Telegram.Service, { token, file }: Found) =>
  Stream.unwrap(telegram.file(token, file)).pipe(
    Stream.interruptWhen(
      Effect.andThen(Effect.sleep(downloadTime), Effect.fail(new TelegramUnavailable({}))),
    ),
    Stream.catchTags({
      MessageRefused: () => Stream.fail(new SourceGone()),
      TokenRefused: () => Stream.fail(new SourceUnavailable()),
      TelegramUnavailable: () => Stream.fail(new SourceUnavailable()),
    }),
  );

const throughApp = (telegram: typeof Telegram.Service, { token, chat, message }: Found) =>
  telegram.largeFile(token, { chat, message }).pipe(
    Stream.catchTags({
      NoApp: () => Stream.fail(new SourceNeedsSetup({ upTo: largestForBots })),
      FileGone: () => Stream.fail(new SourceGone()),
      BotRefused: () => Stream.fail(new SourceUnavailable()),
      Unreachable: () => Stream.fail(new SourceUnavailable()),
      SecretError: () => Stream.fail(new SourceUnavailable()),
    }),
  );

export const throughBotOnly = (
  telegram: typeof Telegram.Service,
  ref: Origin["ref"],
  size?: number,
) =>
  size !== undefined && size > largestForBots
    ? Effect.fail(new SourceNeedsSetup({ upTo: largestForBots }))
    : Effect.map(whereItIs(telegram, ref), (found) =>
        Stream.catchTag(throughBot(telegram, found), "TooLargeForBots", () =>
          Stream.fail(new SourceNeedsSetup({ upTo: largestForBots })),
        ),
      );

export const telegramFiles = Effect.map(Telegram, (telegram): FileSource => ({
  source,
  name: "Telegram",
  fetch: (ref, size) =>
    whereItIs(telegram, ref).pipe(
      Effect.map((found) =>
        size !== undefined && size > largestForBots
          ? throughApp(telegram, found)
          : Stream.catchTag(throughBot(telegram, found), "TooLargeForBots", () =>
              throughApp(telegram, found),
            ),
      ),
      Effect.withSpan("telegram.fetch"),
      Stream.unwrap,
    ),
}));
