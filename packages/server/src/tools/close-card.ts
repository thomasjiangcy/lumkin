import { Effect, Schema } from "effect";

import type { Ask } from "@lumkin/api";
import { closeAsk } from "#thread/answers.ts";
import { allOpenAsks } from "#thread/asks.ts";
import { drop, openHeld } from "#held/actions.ts";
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
      const asks = (yield* Effect.orDie(allOpenAsks())).map(({ thread, ask }) => ({
        id: ask.id,
        thread,
        shown: listed(ask),
        close: closeAsk(thread, ask.toolCallId),
      }));
      const held = (yield* Effect.orDie(openHeld())).map(({ id, threadId, action }) => ({
        id,
        thread: threadId,
        shown: JSON.stringify(
          action.kind === "email"
            ? { id, kind: action.kind, to: action.to, subject: action.subject }
            : action.kind === "invitation"
              ? { id, kind: action.kind, guests: action.guests, title: action.title }
              : { id, kind: action.kind, group: action.group.name, words: action.words },
        ),
        close: drop(id),
      }));
      const open = [...asks, ...held];
      const [only] = open;
      const found =
        card === undefined && open.length === 1 && only?.thread === threadId
          ? only
          : open.find(({ id }) => id === card);

      if (found === undefined) {
        const cards = open.map(({ shown }) => shown).join("\n");

        return yield* new ToolFailed({
          message: cards === "" ? "No cards are open." : `Say which card. Open now:\n${cards}`,
        });
      }

      if (!(yield* Effect.orDie(found.close))) {
        return yield* new ToolFailed({ message: "The owner answered that card just now." });
      }
      return text(`Closed ${found.shown}`);
    }),
});
