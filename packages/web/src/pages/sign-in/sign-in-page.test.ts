import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { SignInPage, SignInPageMessage, UsePasskey } from "./sign-in-page.ts";
import { OpenConversation } from "#pages/open-conversation.ts";

const signIn = HtmlLocator.role("button", { name: "Sign in" });
const status = HtmlLocator.role("status");
const completed = (outcome: "done" | "refused") =>
  SignInPageMessage.CompletedUsePasskey({ outcome });

// The browser's part, and Lumkin's, are in the system test. This is what the page does with them.
it.live("uses a passkey once at a time, and again when it wasn't accepted", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SignInPage, {});

    scene
      .click(signIn)
      .expect(signIn)
      .toBeDisabled()
      .expectExact(UsePasskey.make())
      .resolve(UsePasskey, completed("refused"))
      .expect(status)
      .toHaveText("That passkey wasn't accepted. Try again.")
      .click(signIn)
      .resolve(UsePasskey, completed("done"))
      .expectExact(OpenConversation.make())
      .resolve(OpenConversation, Component.noop)
      .expect(status)
      .toHaveText("Signed in.")
      .expect(signIn)
      .toBeAbsent();
  }),
);
