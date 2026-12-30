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

const button = (name: string) => HtmlLocator.role("button", { name });
const status = HtmlLocator.role("status");
const challenge = "c".repeat(43);
const state = "s".repeat(43);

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
      .resolve(ApproveApp, ConnectAppPageMessage.Approved({ code: "a-code" }))
      .expectExact(ReturnToApp.make({ code: "a-code", state }))
      .resolve(ReturnToApp, Component.noop)
      .expect(status)
      .toHaveText("Done. You can go back to the app.")
      .expect(button("Use passkey"))
      .toBeAbsent()
      .click(button("Open Lumkin"))
      .expectExact(ReturnToApp.make({ code: "a-code", state }))
      .resolve(ReturnToApp, Component.noop);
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
