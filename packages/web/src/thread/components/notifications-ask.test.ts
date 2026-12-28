import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk } from "./ask.ts";
import {
  ConnectApplePush,
  NotificationsAskEvents,
  NotificationsAskMessage,
  NotificationsAskNoDeps,
} from "./notifications-ask.ts";

const opened = HtmlScene.make(NotificationsAskNoDeps, {
  id: "ask-call-push",
  asked: { thread: uuid(3), toolCallId: "call-push" },
});
const choose = HtmlLocator.label("Choose the file");
const alert = HtmlLocator.role("alert");
const file = new File(["-----BEGIN PRIVATE KEY-----"], "AuthKey_ABCDE12345.p8");

it.live("checks the key as soon as it's chosen, and lets another be chosen if it's refused", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .expect(HtmlLocator.role("link", { name: "Open Apple Developer" }))
      .toHaveAttribute("href", "https://developer.apple.com/account/resources/authkeys/add")
      .change(choose, { files: [file] })
      .expectExact(ConnectApplePush.make({ file }))
      .expect(choose)
      .toBeDisabled()
      .resolve(
        ConnectApplePush,
        NotificationsAskMessage.FailedConnectApplePush({ failure: "refused" }),
      )
      .expect(alert)
      .toHaveText(
        "Apple didn't accept that key. Check it's for Sandbox & Production, or make a new one.",
      )
      .change(choose, { files: [file] })
      .expect(alert)
      .toBeAbsent()
      .resolve(ConnectApplePush, NotificationsAskMessage.SucceededConnectApplePush())
      .emitted(NotificationsAskEvents.Connected())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Connected");
  }),
);

it.live("goes on without notifications when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-push" }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineAsk, true);
  }),
);

it.live("has nothing to skip when Lumkin didn't ask", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NotificationsAskNoDeps, {
      id: "notifications",
      asked: null,
    });

    scene
      .expect(HtmlLocator.role("button", { name: "Not now" }))
      .toBeAbsent()
      .change(choose, { files: [file] })
      .resolve(ConnectApplePush, NotificationsAskMessage.SucceededConnectApplePush())
      .emitted(NotificationsAskEvents.Connected());
  }),
);
