import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { DeclinePermission, PermissionAskMessage, PermissionAskNoDeps } from "./permission-ask.ts";

const props = {
  id: "ask-call-permission",
  thread: uuid(3),
  toolCallId: "call-permission",
  askId: uuid(7),
  asked: {
    service: "google" as const,
    account: "ana@example.com",
    permission: "write_drafts" as const,
  },
  problem: null,
};
const allow = HtmlLocator.role("link", { name: "Allow" });
const again = HtmlLocator.role("link", { name: "Open Google again" });
const notNow = HtmlLocator.role("button", { name: "Not now" });
const alert = HtmlLocator.role("alert");

it.live("opens Google for the one thing it asks for", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(PermissionAskNoDeps, props))
      .expect(HtmlLocator.role("group", { name: "Let Lumkin write drafts?" }))
      .toHaveCount(1)
      .expect(
        Locator.text(
          "In ana@example.com. Google's page also mentions sending, but Lumkin can't send email.",
        ),
      )
      .toHaveCount(1)
      .expect(allow)
      .toHaveAttribute("href", `/connections/google/start?ask=${uuid(7)}`)
      .click(allow)
      .expect(Locator.text("Finish on Google's page."))
      .toHaveCount(1)
      .expect(again)
      .toHaveCount(1);
  }),
);

it.live("says what went wrong at Google, until they open it again", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(PermissionAskNoDeps, {
      ...props,
      problem: { at: 1, why: "other-account", account: "ben@example.com" },
    }))
      .expect(alert)
      .toHaveText("You picked ben@example.com. Pick ana@example.com instead.")
      .click(allow)
      .expect(alert)
      .toBeAbsent()
      .expect(again)
      .toHaveCount(1);
  }),
);

it.live("goes on without it when the owner says not now", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(PermissionAskNoDeps, props))
      .click(notNow)
      .expectExact(DeclinePermission.make({ thread: uuid(3), toolCallId: "call-permission" }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclinePermission, PermissionAskMessage.FailedDecline())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);
