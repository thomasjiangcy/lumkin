import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import { DeclineAsk, Lapses } from "./ask.ts";
import { CopyText } from "./copying.ts";
import { GetDeviceLink, DeviceAskMessage, DeviceAskNoDeps } from "./device-ask.ts";

const card = { thread: uuid(3), toolCallId: "call-device" };
const link = {
  url: "https://lumkin.example.com/add-device#hV3qkP0sR8mYtW2xNcA7eLzB5uJdF9gQ1iKoT4vXnCw",
  expiresAt: 1_800_000_000_000,
};

const passkey = HtmlLocator.role("button", { name: "Use passkey" });
const copy = HtmlLocator.role("button", { name: "Copy link" });
const code = HtmlLocator.role("img", { name: "The code for the other device" });
const alert = HtmlLocator.role("alert");

const opened = HtmlScene.make(DeviceAskNoDeps, { id: "ask-call-device", ...card });

it.live("shows the code only after a passkey, to scan or to copy", () =>
  Effect.gen(function* () {
    (yield* opened)
      .expect(code)
      .toBeAbsent()
      .click(passkey)
      .expectExact(GetDeviceLink.make(card))
      .resolve(GetDeviceLink, DeviceAskMessage.SucceededGetDeviceLink(link))
      .expectMount(Lapses({ expiresAt: link.expiresAt }))
      .expect(code)
      .toHaveCount(1)
      .expect(passkey)
      .toBeAbsent()
      .click(copy)
      .expectExact(CopyText.make({ text: link.url }))
      .resolve(CopyText, "copied")
      .expect(HtmlLocator.role("button", { name: "Copied" }))
      .toHaveCount(1);
  }),
);

it.live("takes the code away when it runs out, and asks for the passkey again", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(passkey)
      .resolve(GetDeviceLink, DeviceAskMessage.SucceededGetDeviceLink(link))
      .mounted(Lapses)
      .expect(code)
      .toBeAbsent()
      .expect(alert)
      .toHaveText("The code ran out. Use your passkey for a new one.")
      .click(passkey)
      .expect(alert)
      .toBeAbsent()
      .expectExact(GetDeviceLink.make(card))
      .resolve(GetDeviceLink, DeviceAskMessage.SucceededGetDeviceLink(link))
      .expectMount(Lapses({ expiresAt: link.expiresAt }))
      .expect(code)
      .toHaveCount(1);
  }),
);

it.live("says what went wrong, and can be put off", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(passkey)
      .resolve(GetDeviceLink, DeviceAskMessage.FailedGetDeviceLink({ problem: "refused" }))
      .expect(alert)
      .toHaveText("That passkey wasn't accepted. Try again.")
      .click(passkey)
      .resolve(GetDeviceLink, DeviceAskMessage.FailedGetDeviceLink({ problem: "gone" }))
      .expect(alert)
      .toHaveText("This was already answered. Ask Lumkin for a new one.")
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineAsk.make(card))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineAsk, true)
      .expect(Locator.text("Use your passkey to see the code."))
      .toHaveCount(1);
  }),
);
