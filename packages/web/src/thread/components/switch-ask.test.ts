import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { DeclineSwitch, SwitchAskMessage, SwitchAskNoDeps, SwitchModel } from "./switch-ask.ts";

const props = {
  id: "ask-call-switch",
  thread: 3,
  toolCallIds: ["call-switch"],
  provider: "chatgpt_plan" as const,
};
const calls = { thread: 3, toolCallIds: ["call-switch"] };

const switchTo = HtmlLocator.role("button", { name: "Switch" });
const notNow = HtmlLocator.role("button", { name: "Not now" });
const alert = HtmlLocator.role("alert");

it.live("says what switching costs, and switches once the owner says so", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SwitchAskNoDeps, props);

    scene
      .expect(HtmlLocator.role("form", { name: "Switch to your ChatGPT plan?" }))
      .toHaveCount(1)
      .expect(
        Locator.text(
          "Its first reply reads this thread without the cache, which uses more of your plan.",
        ),
      )
      .toHaveCount(1)
      .click(switchTo)
      .expectExact(SwitchModel.make(calls))
      .expect(HtmlLocator.role("button", { name: "Switching…" }))
      .toBeDisabled()
      .resolve(SwitchModel, SwitchAskMessage.FailedSwitch())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(switchTo)
      .expectExact(SwitchModel.make(calls))
      .resolve(SwitchModel, SwitchAskMessage.SucceededSwitch())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Switched")
      .expect(switchTo)
      .toBeAbsent();
  }),
);

it.live("says an API key costs more", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SwitchAskNoDeps, { ...props, provider: "openai_api" });

    scene
      .expect(
        Locator.text("Its first reply reads this thread without the cache, which costs more."),
      )
      .toHaveCount(1);
  }),
);

it.live("goes on with the model Lumkin has when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SwitchAskNoDeps, props);

    scene
      .click(notNow)
      .expectExact(DeclineSwitch.make(calls))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .expect(switchTo)
      .toBeDisabled()
      .resolve(DeclineSwitch, SwitchAskMessage.SucceededDecline());
  }),
);
