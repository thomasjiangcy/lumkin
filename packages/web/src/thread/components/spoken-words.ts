import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { ChevronDown } from "lucide";

import { Icon } from "#components/icons.ts";

const SpokenWordsMessage = UiSchema.TaggedEnum({ Toggled: {} });

const shownBeforeFolding = 180;

export const SpokenWords = Html.component({
  name: "SpokenWords",
  props: Schema.Struct({
    words: Schema.NullOr(Schema.String),
    note: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({ unfolded: Schema.Boolean }),
  message: SpokenWordsMessage,
}).make({
  init: () => ({ unfolded: false }),
  update: {
    Toggled: ($) => $.evolve({ unfolded: !$.model.unfolded }),
  },
  view: (h, { unfolded }) => {
    const { words, note } = h.props;
    const long = words !== null && words.length > shownBeforeFolding;

    return h.div.class("spoken").children(
      words !== null && h.p.class("words", long && !unfolded && "folded").children(words),
      long &&
        h.button
          .class("more", "reach", unfolded && "open")
          .attrs({ type: "button", "aria-expanded": String(unfolded) })
          .on("click", SpokenWordsMessage.Toggled())
          .children(unfolded ? "Show less" : "Show all", Icon(h, ChevronDown)),
      note !== null && h.p.class("note").children(note),
    );
  },
});
