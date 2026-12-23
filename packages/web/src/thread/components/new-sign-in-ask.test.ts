import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { DateTime, Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { AnswerNewSignIn, NewSignInAskMessage, NewSignInAskNoDeps } from "./new-sign-in-ask.ts";

const now = Date.UTC(2026, 11, 23, 7, 30);
const props = {
  id: uuid(1),
  device: { app: "chrome" as const, system: "windows" as const },
  signedInAt: now - 5 * 60_000,
  now,
  timeZone: "Asia/Singapore",
};
const signedInAt = DateTime.formatUtc(DateTime.makeUnsafe(Date.UTC(2026, 11, 23, 15, 25)), {
  hour: "numeric",
  minute: "2-digit",
});
const mine = HtmlLocator.role("button", { name: "Yes, it was me" });
const notMine = HtmlLocator.role("button", { name: "No, sign it out" });
const opened = HtmlScene.make(NewSignInAskNoDeps, props);

it.live("asks when it was, and keeps the sign-in that was you", () =>
  Effect.gen(function* () {
    (yield* opened)
      .expect(Locator.text(`Today at ${signedInAt}. Was it you?`))
      .toHaveCount(1)
      .click(mine)
      .expectExact(AnswerNewSignIn.make({ id: props.id, answer: "mine" }))
      .expect(notMine)
      .toBeDisabled()
      .resolve(AnswerNewSignIn, NewSignInAskMessage.SucceededAnswer());
  }),
);

it.live("signs out the one that wasn't you, and lets you try again when that fails", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(notMine)
      .expectExact(AnswerNewSignIn.make({ id: props.id, answer: "not-mine" }))
      .expect(HtmlLocator.role("button", { name: "Signing out…" }))
      .toBeDisabled()
      .resolve(AnswerNewSignIn, NewSignInAskMessage.FailedAnswer())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(notMine)
      .expectExact(AnswerNewSignIn.make({ id: props.id, answer: "not-mine" }))
      .resolve(AnswerNewSignIn, NewSignInAskMessage.SucceededAnswer());
  }),
);
