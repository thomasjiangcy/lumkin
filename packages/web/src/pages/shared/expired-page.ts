import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Flame } from "#components/flame.ts";
import { words } from "#words.ts";

export const ExpiredPage = Html.component({
  name: "ExpiredPage",
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    h.main
      .class("expired-page")
      .children(
        h.div.class("expired-page-brand").children(Flame(h), h.span.children("Lumkin")),
        h.h1.children(words.expiredPageTitle),
        h.p.children(words.expiredPageAsk),
      ),
});
