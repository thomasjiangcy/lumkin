import { Duration, Effect, Option } from "effect";

import { type Bot, Telegram } from "#connections/telegram.ts";
import { answeredCards, linkedState, linkedThreads, recordEdited } from "#external/threads.ts";
import { closedText } from "./cards.ts";

const closingLasts = Duration.seconds(10);

export const closeAnswered = Effect.fn("telegram.closeAnswered")(
  function* (bot: Bot) {
    const telegram = yield* Telegram;

    for (const threadId of yield* linkedThreads("telegram")) {
      const linked = yield* linkedState("telegram", threadId);

      if (Option.isNone(linked)) {
        continue;
      }
      const { id, externalId } = linked.value;

      for (const card of yield* answeredCards(id)) {
        yield* telegram.closeCard(
          bot.token,
          Number(externalId),
          Number(card.externalId),
          closedText(card),
        );
        yield* recordEdited(id, card.externalId);
      }
    }
  },
  Effect.timeout(closingLasts),
  Effect.catchCause((cause) => Effect.logWarning("Couldn't close a Telegram card", cause)),
);
