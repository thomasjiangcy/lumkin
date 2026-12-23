import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

import { ShowAll } from "./show-all.ts";

const foldsAfter = 13;
const fewestInALine = 15;

export const mayFold = (words: string) =>
  words.split("\n").length + words.length / fewestInALine > foldsAfter;

const isTooTall = (words: HTMLElement) =>
  Math.round(words.scrollHeight / parseFloat(getComputedStyle(words).lineHeight)) > foldsAfter;

export const Folds = Mount.makeStream("Folds", { beforeCommit: true }, (words: HTMLElement) =>
  Stream.concat(
    Stream.fromEffect(Effect.sync(() => isTooTall(words))),
    Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new ResizeObserver(() => {
            Queue.offerUnsafe(queue, isTooTall(words));
          });
          observer.observe(words);
          return observer;
        }),
        (observer) => Effect.sync(() => observer.disconnect()),
      ),
    ),
  ),
);

const LongWordsMessage = UiSchema.TaggedEnum({
  Toggled: {},
  Measured: { folds: Schema.Boolean },
});

export const LongWords = Html.component({
  name: "LongWords",
  props: Schema.Struct({ words: Schema.String }),
  model: Schema.Struct({ folds: Schema.Boolean, unfolded: Schema.Boolean }),
  message: LongWordsMessage,
}).make({
  init: () => ({ folds: false, unfolded: false }),
  update: {
    Toggled: ($) => $.evolve({ unfolded: !$.model.unfolded }),
    Measured: ($, { folds }) => $.evolve({ folds }),
  },
  view: (h, { folds, unfolded }) =>
    h.div.class("long-words").children(
      h.p
        .class("words", folds && !unfolded && "folded")
        .onMount(Folds().pipe(Mount.map((folds) => LongWordsMessage.Measured({ folds }))))
        .children(h.props.words),
      folds && ShowAll(h, unfolded).on("click", LongWordsMessage.Toggled()),
    ),
});
