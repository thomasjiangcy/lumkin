import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ApproveApp,
  ConnectAppPage,
  ConnectAppPageMessage,
  ReturnToApp,
} from "./connect-app-page.ts";
import { Lapses } from "#thread/components/ask.ts";

const button = (name: string) => HtmlLocator.role("button", { name });
const status = HtmlLocator.role("status");
const challenge = "c".repeat(43);
const state = "s".repeat(43);
const approval = { code: "a-code", expiresAt: Date.UTC(2100, 0) };

it.live("asks for a passkey, then goes back to the app with the code", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectAppPage, { challenge, state });

    scene
      .expect(status)
      .toHaveText("Only if you just opened it yourself.")
      .click(button("Use passkey"))
      .expect(button("Use passkey"))
      .toBeDisabled()
      .expect(button("Not now"))
      .toBeDisabled()
      .expectExact(ApproveApp.make({ challenge }))
      .resolve(ApproveApp, ConnectAppPageMessage.NotApproved({ why: "refused" }))
      .expect(status)
      .toHaveText("That passkey wasn't accepted. Try again.")
      .click(button("Use passkey"))
      .resolve(ApproveApp, ConnectAppPageMessage.NotApproved({ why: "failed" }))
      .expect(status)
      .toHaveText("Lumkin didn't answer. Check your connection, and try again.")
      .click(button("Use passkey"))
      .resolve(ApproveApp, ConnectAppPageMessage.Approved(approval))
      .expectExact(ReturnToApp.make({ code: "a-code", state }))
      .resolve(ReturnToApp, Component.noop)
      .expect(status)
      .toHaveText("Open Lumkin to finish.")
      .expect(button("Use passkey"))
      .toBeAbsent()
      .expectMount(Lapses({ expiresAt: approval.expiresAt }))
      .click(button("Open Lumkin"))
      .expectExact(ReturnToApp.make({ code: "a-code", state }))
      .resolve(ReturnToApp, Component.noop)
      .mounted(Lapses)
      .expect(status)
      .toHaveText("You can close this page.")
      .expect(button("Open Lumkin"))
      .toBeAbsent();
  }),
);

it.live("connects nothing when it's turned down", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectAppPage, { challenge, state });

    scene
      .click(button("Not now"))
      .expect(status)
      .toHaveText("Nothing was connected. You can close this page.")
      .expect(button("Use passkey"))
      .toBeAbsent();
  }),
);

it.live.each([
  { challenge: "", state },
  { challenge, state: "" },
  { challenge: `${challenge}&`, state },
])("won't take a passkey for a link the app didn't make", (props) =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectAppPage, props);

    scene
      .expect(status)
      .toHaveText("This link doesn't work. Connect from the Lumkin app instead.")
      .expect(button("Use passkey"))
      .toBeAbsent();
  }),
);
