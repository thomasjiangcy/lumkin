import { Effect, Option, Stream } from "effect";

import type { TelegramOrigin } from "@lumkin/api/content.ts";
import { Telegram } from "#connections/telegram.ts";
import { type FileSource, SourceGone, SourceUnavailable } from "#files/sources.ts";

export const telegramFiles = Effect.map(
  Telegram,
  (telegram): FileSource<typeof TelegramOrigin.Type> => ({
    name: "Telegram",
    fetch: Effect.fn("telegram.fetch")(function* (origin) {
      const bot = yield* telegram.bot.pipe(Effect.orElseSucceed(() => Option.none()));

      if (Option.isNone(bot)) {
        return yield* new SourceUnavailable();
      }
      const contents = yield* telegram.file(bot.value.token, origin.file).pipe(
        Effect.catchTags({
          MessageRefused: () => Effect.fail(new SourceGone()),
          TokenRefused: () => Effect.fail(new SourceUnavailable()),
          TelegramUnavailable: () => Effect.fail(new SourceUnavailable()),
        }),
      );

      return Stream.mapError(contents, () => new SourceUnavailable());
    }),
  }),
);
