import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { OpenThread } from "#pages/open-thread.ts";
import { AddDevice, AddDevicePage, AddDevicePageMessage } from "./add-device-page.ts";

const create = HtmlLocator.role("button", { name: "Create a passkey" });
const signIn = HtmlLocator.role("link", { name: "Sign in" });
const status = HtmlLocator.role("status");
const completed = (outcome: "done" | "cancelled" | "unusable" | "has-passkey") =>
  AddDevicePageMessage.CompletedAddDevice({ outcome });

const opened = HtmlScene.make(AddDevicePage, { code: "code" });

it.live("makes a passkey once at a time, and again when none was made", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(create)
      .expect(create)
      .toBeDisabled()
      .expectExact(AddDevice.make({ code: "code" }))
      .resolve(AddDevice, completed("cancelled"))
      .expect(status)
      .toHaveText("No passkey was made. Try again, or open this page in Safari or Chrome.")
      .click(create)
      .resolve(AddDevice, completed("done"))
      .expectExact(OpenThread.make())
      .resolve(OpenThread, Component.noop)
      .expect(status)
      .toHaveText("Done. You're signed in here.")
      .expect(create)
      .toBeAbsent();
  }),
);

it.live("offers to sign in where there's a passkey already, and nothing once the link ends", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(create)
      .resolve(AddDevice, completed("has-passkey"))
      .expect(status)
      .toHaveText("This device already has your passkey.")
      .expect(create)
      .toBeAbsent()
      .expect(signIn)
      .toHaveCount(1);

    (yield* opened)
      .click(create)
      .resolve(AddDevice, completed("unusable"))
      .expect(status)
      .toHaveText("This link doesn't work. It may have expired or been used. Ask for a new one.")
      .expect(create)
      .toBeAbsent()
      .expect(signIn)
      .toBeAbsent();
  }),
);
