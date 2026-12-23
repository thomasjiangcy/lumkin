import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { ShowAll } from "./show-all.ts";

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

    return h.div
      .class("spoken")
      .children(
        words !== null && h.p.class("words", long && !unfolded && "folded").children(words),
        long && ShowAll(h, unfolded).on("click", SpokenWordsMessage.Toggled()),
        note !== null && h.p.class("note").children(note),
      );
  },
});
