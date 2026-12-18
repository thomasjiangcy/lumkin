import { Effect, Option } from "effect";

import type { Ask as AskSchema } from "@lumkin/api";
import { Google } from "#connections/google.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#connections/telegram.ts";
import type { Opened } from "#thread/asks.ts";

type Ask = typeof AskSchema.Type;

export const withFacts = Effect.fn("asks.withFacts")(function* (ask: Opened) {
  switch (ask.kind) {
    case "google": {
      const google = yield* Google;
      const clientSaved = yield* google.clientSaved;
      const adding = (yield* google.accounts).length > 0;

      return { toolCallId: ask.toolCallId, kind: "google", clientSaved, adding } satisfies Ask;
    }
    case "telegram": {
      const bot = yield* Effect.flatMap(Telegram, ({ bot }) => bot);

      return {
        toolCallId: ask.toolCallId,
        kind: "telegram",
        bot: Option.match(bot, { onNone: () => null, onSome: ({ username }) => username }),
        paired: Option.exists(bot, ({ started }) => started),
      } satisfies Ask;
    }
    case "search": {
      const free = yield* Effect.flatMap(Parallel, ({ free }) => free);

      return {
        toolCallId: ask.toolCallId,
        kind: "search",
        ranOut: Option.exists(free, ({ ranOut }) => ranOut),
      } satisfies Ask;
    }
    case "model":
      return { toolCallId: ask.toolCallId, kind: "model" } satisfies Ask;
    case "switch-model":
      return ask;
  }
});
