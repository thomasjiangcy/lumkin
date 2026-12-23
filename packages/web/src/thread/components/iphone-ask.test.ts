import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import { Lapses } from "./ask.ts";
import {
  CopyIPhoneLink,
  DeclineIPhoneAsk,
  GetIPhoneLink,
  IPhoneAskMessage,
  IPhoneAskNoDeps,
} from "./iphone-ask.ts";

const card = { thread: uuid(3), toolCallId: "call-iphone" };
const link = {
  url: "https://lumkin.example.com/#hV3qkP0sR8mYtW2xNcA7eLzB5uJdF9gQ1iKoT4vXnCw",
  expiresAt: 1_800_000_000_000,
};

const passkey = HtmlLocator.role("button", { name: "Use passkey" });
const copy = HtmlLocator.role("button", { name: "Copy code" });
const code = HtmlLocator.role("img", { name: "The code for the Lumkin app" });
const alert = HtmlLocator.role("alert");

const opened = HtmlScene.make(IPhoneAskNoDeps, { id: "ask-call-iphone", ...card });

it.live("shows the code only after a passkey, to scan or to copy", () =>
  Effect.gen(function* () {
    (yield* opened)
      .expect(code)
      .toBeAbsent()
      .click(passkey)
      .expectExact(GetIPhoneLink.make(card))
      .resolve(GetIPhoneLink, IPhoneAskMessage.SucceededGetIPhoneLink(link))
      .expectMount(Lapses({ expiresAt: link.expiresAt }))
      .expect(code)
      .toHaveCount(1)
      .expect(passkey)
      .toBeAbsent()
      .click(copy)
      .expectExact(CopyIPhoneLink.make({ url: link.url }))
      .resolve(CopyIPhoneLink, IPhoneAskMessage.SucceededCopyIPhoneLink())
      .expect(HtmlLocator.role("button", { name: "Copied" }))
      .toHaveCount(1);
  }),
);

it.live("takes the code away when it runs out, and asks for the passkey again", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(passkey)
      .resolve(GetIPhoneLink, IPhoneAskMessage.SucceededGetIPhoneLink(link))
      .mounted(Lapses)
      .expect(code)
      .toBeAbsent()
      .expect(alert)
      .toHaveText("The code ran out. Use your passkey for a new one.")
      .click(passkey)
      .expect(alert)
      .toBeAbsent()
      .expectExact(GetIPhoneLink.make(card))
      .resolve(GetIPhoneLink, IPhoneAskMessage.SucceededGetIPhoneLink(link))
      .expectMount(Lapses({ expiresAt: link.expiresAt }))
      .expect(code)
      .toHaveCount(1);
  }),
);

it.live("says what went wrong, and can be put off", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(passkey)
      .resolve(GetIPhoneLink, IPhoneAskMessage.FailedGetIPhoneLink({ problem: "refused" }))
      .expect(alert)
      .toHaveText("That passkey wasn't accepted. Try again.")
      .click(passkey)
      .resolve(GetIPhoneLink, IPhoneAskMessage.FailedGetIPhoneLink({ problem: "gone" }))
      .expect(alert)
      .toHaveText("This was already answered. Ask Lumkin for a new one.")
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineIPhoneAsk.make(card))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineIPhoneAsk, IPhoneAskMessage.SucceededDeclineIPhoneAsk())
      .expect(Locator.text("Use your passkey to see the code."))
      .toHaveCount(1);
  }),
);
