import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk } from "./ask.ts";
import { GoogleDriveAskNoDeps } from "./google-drive-ask.ts";

const page = "https://console.cloud.google.com/flows/enableapi?apiid=drive.googleapis.com";
const props = {
  id: "ask-call-drive",
  thread: uuid(3),
  toolCallId: "call-drive",
  page,
  neededBy: null,
};
const turnOn = HtmlLocator.role("link", { name: "Turn on" });

it.live("opens Google's page, and says Lumkin carries on by itself", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(GoogleDriveAskNoDeps, props))
      .expect(HtmlLocator.role("group", { name: "Turn on Google Drive?" }))
      .toHaveCount(1)
      .expect(Locator.text("Once, for everyone here."))
      .toHaveCount(1)
      .expect(turnOn)
      .toHaveAttribute("href", page)
      .click(turnOn)
      .expect(Locator.text("Press Enable on Google's page. Lumkin carries on by itself."))
      .toHaveCount(1)
      .expect(HtmlLocator.role("link", { name: "Open Google again" }))
      .toHaveCount(1);
  }),
);

it.live("says who needs it, and can be left for later", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(GoogleDriveAskNoDeps, { ...props, neededBy: "Ben" }))
      .expect(Locator.text("Ben needs it. Once, for everyone here."))
      .toHaveCount(1)
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-drive" }))
      .resolve(DeclineAsk, false)
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);
