import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { CreatePasskey, SetupPage, SetupPageMessage } from "./setup-page.ts";
import { OpenThread } from "#pages/open-thread.ts";

const create = HtmlLocator.role("button", { name: "Create a passkey" });
const status = HtmlLocator.role("status");
const completed = (outcome: "done" | "cancelled") =>
  SetupPageMessage.CompletedCreatePasskey({ outcome });

it.live("makes a passkey once at a time, and again when none was made", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SetupPage, { token: "token", invited: false });

    scene
      .click(create)
      .expect(create)
      .toBeDisabled()
      .expectExact(CreatePasskey.make({ token: "token" }))
      .resolve(CreatePasskey, completed("cancelled"))
      .expect(status)
      .toHaveText("No passkey was made. Try again, or open this page in Safari or Chrome.")
      .click(create)
      .resolve(CreatePasskey, completed("done"))
      .expectExact(OpenThread.make())
      .resolve(OpenThread, Component.noop)
      .expect(status)
      .toHaveText("Done. You're Lumkin's owner, and signed in.")
      .expect(create)
      .toBeAbsent();
  }),
);
