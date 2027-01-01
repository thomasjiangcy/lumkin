import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { OpenThread } from "#pages/open-thread.ts";
import { words } from "#words.ts";

export const isMac = () => /\bMacintosh\b/.test(navigator.userAgent) && !navigator.maxTouchPoints;

const download = "https://github.com/thomasjiangcy/lumkin/releases/latest/download/Lumkin.dmg";

export const MacPageMessage = UiSchema.TaggedEnum({
  ClickedDownload: {},
  ClickedOpen: {},
  ClickedInBrowser: {},
});

export class Follow extends Command.Service<Follow>()("mac/Follow", {
  args: { url: Schema.String },
}) {
  static readonly layer = this.toLayer(({ url }) => Effect.sync(() => location.assign(url)));
}

export const MacPage = Html.component({
  name: "MacPage",
  props: Schema.Struct({ origin: Schema.String }),
  model: Schema.Struct({ downloaded: Schema.Boolean }),
  message: MacPageMessage,
}).make({
  init: () => ({ downloaded: false }),
  update: {
    ClickedDownload: ($) => $.evolve({ downloaded: true }).run(Follow.make({ url: download })),
    ClickedOpen: ($) =>
      $.run(
        Follow.make({
          url: `lumkin://connect?${new URLSearchParams({ server: $.props.origin }).toString()}`,
        }),
      ),
    ClickedInBrowser: ($) => $.run(OpenThread.make()),
  },
  view: (h, { downloaded }) =>
    h.main.class("passkey-page").children(
      h.h1.children(downloaded ? words.macPageInstalled : words.macPageTitle),
      h.p.attr("role", "status").children(downloaded ? words.macPageConnect : words.macPageOffer),
      h.div.class("passkey-actions").children(
        Button(h, {
          props: { type: "button" },
          onPress: downloaded ? MacPageMessage.ClickedOpen() : MacPageMessage.ClickedDownload(),
        })
          .class("button", "primary")
          .children(downloaded ? words.connectAppPageOpen : words.releaseDownload),
        Button(h, { props: { type: "button" }, onPress: MacPageMessage.ClickedInBrowser() })
          .class("button", "quiet")
          .children(words.macPageInBrowser),
      ),
    ),
});
