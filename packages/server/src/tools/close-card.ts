import { Effect, Schema } from "effect";

import type { Ask } from "@lumkin/api";
import { closeAsk } from "#thread/answers.ts";
import { allOpenAsks } from "#thread/asks.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const listed = (ask: typeof Ask.Type) =>
  JSON.stringify(ask, (key, value) => (key === "toolCallId" ? undefined : value));

export const closeCard = makeTool({
  name: "close_card",
  description:
    "Closes a card you showed the owner that isn't needed anymore: they changed their mind, or it was wrong and you'll show a new one. Closing an invite stops its link from working. It doesn't undo anything a card already did.",
  parameters: Schema.Struct({
    card: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "Which card, by its id. Leave it out to close the only one open. When there are more, you're told their ids.",
      }),
    ),
  }),
  replay: "safe",
  run: ({ card }) =>
    Effect.gen(function* () {
      const open = yield* Effect.orDie(allOpenAsks());
      const found =
        card === undefined && open.length === 1 ? open[0] : open.find(({ ask }) => ask.id === card);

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
