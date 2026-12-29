import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { words } from "#words.ts";
import { openOutsideTelegram } from "./telegram.ts";

export const OpenOutsidePageMessage = UiSchema.TaggedEnum({ ClickedOpen: {} });

export const OpenOutside = Command.make(
  "OpenOutside",
  { args: { url: Schema.String } },
  ({ url }) => Effect.sync(() => openOutsideTelegram(url)),
);

export const OpenOutsidePage = Html.component({
  name: "OpenOutsidePage",
  props: Schema.Struct({ url: Schema.String }),
  model: Schema.Struct({}),
  message: OpenOutsidePageMessage,
}).make({
  init: () => ({}),
  update: {
    ClickedOpen: ($) => $.run(OpenOutside.make({ url: $.props.url }).pipe(Command.asNoop)),
  },
  view: (h) =>
    h.main.class("passkey-page").children(
      h.p.children(words.nookPageOutside),
      Button(h, { props: { type: "button" }, onPress: OpenOutsidePageMessage.ClickedOpen() })
        .class("button", "primary")
        .children(words.nookPageOpenBrowser),
    ),
});
