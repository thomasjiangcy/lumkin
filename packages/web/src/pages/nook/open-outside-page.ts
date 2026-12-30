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

const said = {
  nook: words.nookPageOutside,
  "groups-nook": words.nookPageNotTheirs,
  "nook-in-app": words.nookPageInTheApp,
  "all-nooks": words.nookPageAllOutside,
};

export const OpenOutsidePage = Html.component({
  name: "OpenOutsidePage",
  props: Schema.Struct({
    url: Schema.String,
    opens: Schema.Literals(["nook", "groups-nook", "nook-in-app", "all-nooks"]),
  }),
  model: Schema.Struct({}),
  message: OpenOutsidePageMessage,
}).make({
  init: () => ({}),
  update: {
    ClickedOpen: ($) => $.run(OpenOutside.make({ url: $.props.url }).pipe(Command.asNoop)),
  },
  view: (h) =>
    h.main.class("passkey-page").children(
      h.p.children(said[h.props.opens]),
      h.props.opens !== "nook-in-app" &&
        Button(h, { props: { type: "button" }, onPress: OpenOutsidePageMessage.ClickedOpen() })
          .class("button", "primary")
          .children(words.nookPageOpenBrowser),
    ),
});
