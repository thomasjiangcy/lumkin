import { Effect, Option, Schema, Stream } from "effect";

import { Telegram } from "#connections/telegram.ts";
import { type FileSource, SourceGone, SourceUnavailable } from "#files/sources.ts";

export const Ref = Schema.Struct({
  chat: Schema.Int,
  message: Schema.Int,
  file: Schema.String,
});

export const source = "telegram";

export const telegramFiles = Effect.map(Telegram, (telegram): FileSource => ({
  source,
  name: "Telegram",
  fetch: Effect.fn("telegram.fetch")(function* (ref) {
    const { file } = yield* Schema.decodeUnknownEffect(Ref)(ref).pipe(
      Effect.mapError(() => new SourceGone()),
    );
    const bot = yield* telegram.bot.pipe(Effect.orElseSucceed(() => Option.none()));

    if (Option.isNone(bot)) {
      return yield* new SourceUnavailable();
    }
    const contents = yield* telegram.file(bot.value.token, file).pipe(
      Effect.catchTags({
        MessageRefused: () => Effect.fail(new SourceGone()),
        TokenRefused: () => Effect.fail(new SourceUnavailable()),
        TelegramUnavailable: () => Effect.fail(new SourceUnavailable()),
      }),
    );

    return Stream.mapError(contents, () => new SourceUnavailable());
  }),
}));
