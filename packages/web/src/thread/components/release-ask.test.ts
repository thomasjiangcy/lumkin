import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { AnswerRelease, ReleaseAskMessage, ReleaseAskNoDeps } from "./release-ask.ts";

const props = {
  version: "0.29.0",
  running: "0.28.0",
  news: ["Hold the microphone to talk"],
  step: "ready" as const,
};
const notNow = HtmlLocator.role("button", { name: "Not now" });
const button = (name: string) => HtmlLocator.role("button", { name });

it.live("says what's new, and lets you try again when Update didn't go through", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(ReleaseAskNoDeps, props))
      .expect(Locator.text("New in 0.29:"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("listitem"))
      .toHaveText("Hold the microphone to talk")
      .click(button("Update"))
      .expectExact(AnswerRelease.make({ version: "0.29.0", answer: "update" }))
      .expect(notNow)
      .toBeDisabled()
      .resolve(AnswerRelease, ReleaseAskMessage.FailedAnswer())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(notNow)
      .expectExact(AnswerRelease.make({ version: "0.29.0", answer: "skip" }))
      .resolve(AnswerRelease, ReleaseAskMessage.SucceededAnswer());
  }),
);

it.live("says which version is still there after an update failed", () =>
  Effect.gen(function* () {
    (yield* HtmlScene.make(ReleaseAskNoDeps, { ...props, step: "failed" }))
      .expect(Locator.text("You're still on 0.28, with everything as it was."))
      .toHaveCount(1)
      .expect(HtmlLocator.role("listitem"))
      .toBeAbsent()
      .click(button("Try again"))
      .expectExact(AnswerRelease.make({ version: "0.29.0", answer: "update" }))
      .resolve(AnswerRelease, ReleaseAskMessage.SucceededAnswer());
  }),
);
