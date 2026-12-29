import { Duration, Effect, Option } from "effect";

import { ownersWords } from "#words.ts";
import { closedCard } from "./cards.ts";
import type { Channel } from "./channel.ts";
import { answeredCards, linkedState, linkedThreads, recordEdited } from "./threads.ts";

const closingLasts = Duration.seconds(10);

export const closeAnswered = Effect.fn("external.closeAnswered")(
  function* (channel: Channel) {
    const words = yield* ownersWords;

    for (const threadId of yield* linkedThreads(channel.provider)) {
      const linked = yield* linkedState(channel.provider, threadId);

      if (Option.isNone(linked)) {
        continue;
      }
      const { id, externalId } = linked.value;

      for (const card of yield* answeredCards(id)) {
        yield* channel.editCard(externalId, card.externalId, closedCard(words, card));
        yield* recordEdited(id, card.externalId);
      }
    }
  },
  Effect.timeout(closingLasts),
  Effect.catchCause((cause) => Effect.logWarning("Couldn't close a card", cause)),
);
