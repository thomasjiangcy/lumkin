import { Duration, Effect, Option } from "effect";

import { type Bot, Telegram } from "#connections/telegram.ts";
import { closedCard } from "#external/cards.ts";
import { answeredCards, linkedState, linkedThreads, recordEdited } from "#external/threads.ts";
import { ownersWords } from "#words.ts";
import { drawn } from "./drawn.ts";

const closingLasts = Duration.seconds(10);

export const closeAnswered = Effect.fn("telegram.closeAnswered")(
  function* (bot: Bot) {
    const telegram = yield* Telegram;
    const words = yield* ownersWords;

    for (const threadId of yield* linkedThreads("telegram")) {
      const linked = yield* linkedState("telegram", threadId);

      if (Option.isNone(linked)) {
        continue;
      }
      const { id, externalId } = linked.value;

      for (const card of yield* answeredCards(id)) {
        yield* telegram.editCard(
          bot.token,
          Number(card.externalId),
          drawn(Number(externalId), closedCard(words, card)),
        );
        yield* recordEdited(id, card.externalId);
      }
    }
  },
  Effect.timeout(closingLasts),
  Effect.catchCause((cause) => Effect.logWarning("Couldn't close a Telegram card", cause)),
);
