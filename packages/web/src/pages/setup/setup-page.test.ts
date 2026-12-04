import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { CreatePasskey, SetupPage, SetupPageMessage } from "./setup-page.ts";
import { OpenConversation } from "#pages/open-conversation.ts";

const create = HtmlLocator.role("button", { name: "Create a passkey" });
const status = HtmlLocator.role("status");
const completed = (outcome: "done" | "cancelled") =>
  SetupPageMessage.CompletedCreatePasskey({ outcome });

// The browser's part, and Lumkin's, are in the system test. This is what the page does with them.
it.live("makes a passkey once at a time, and again when none was made", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SetupPage, { token: "token" });

    scene
      .click(create)
      .expect(create)
      .toBeDisabled()
      .expectExact(CreatePasskey.make({ token: "token" }))
      .resolve(CreatePasskey, completed("cancelled"))
      .expect(status)
      .toHaveText("No passkey was made. Try again.")
      .click(create)
      .resolve(CreatePasskey, completed("done"))
      .expectExact(OpenConversation.make())
      .resolve(OpenConversation, Component.noop)
      .expect(status)
      .toHaveText("Done. You're Lumkin's owner, and signed in.")
      .expect(create)
      .toBeAbsent();
  }),
);
