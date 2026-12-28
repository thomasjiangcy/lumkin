import { Effect, Schema } from "effect";

import type { Ask } from "@lumkin/api";
import { closeAsk } from "#thread/answers.ts";
import { allOpenAsks } from "#thread/asks.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const unlisted = new Set(["toolCallId", "message"]);

const listed = (ask: typeof Ask.Type) =>
  JSON.stringify(ask, (key, value) => (unlisted.has(key) ? undefined : value));

export const closeCard = makeTool({
  name: "thread__close_card",
  description:
    "Closes a card you showed the owner that they haven't answered. Use it when they ask, or whenever you judge a card isn't needed anymore, without asking first: they changed their mind, it was wrong, or things moved on. Leave a card open if they may still want it. Closing an invite stops its link from working. It doesn't undo anything a card already did.",
  parameters: Schema.Struct({
    card: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "Which card, by its id. Leave it out when the only one open is in this thread. Otherwise you're told which are open, with their ids.",
      }),
    ),
  }),
  replay: "safe",
  run: ({ card }, { threadId }) =>
    Effect.gen(function* () {
      const open = yield* Effect.orDie(allOpenAsks());
      const found =
        card === undefined && open.length === 1 && open[0]?.thread === threadId
          ? open[0]
          : open.find(({ ask }) => ask.id === card);

      if (found === undefined) {
        const cards = open.map(({ ask }) => listed(ask)).join("\n");

        return yield* new ToolFailed({
          message: cards === "" ? "No cards are open." : `Say which card. Open now:\n${cards}`,
        });
      }

      if (!(yield* Effect.orDie(closeAsk(found.thread, found.ask.toolCallId)))) {
        return yield* new ToolFailed({ message: "The owner answered that card just now." });
      }
      return text(`Closed ${listed(found.ask)}`);
    }),
});
