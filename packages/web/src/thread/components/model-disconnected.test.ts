import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ModelDisconnectedEvents,
  ModelDisconnectedMessage,
  ModelDisconnectedNoDeps,
  UseModel,
} from "./model-disconnected.ts";

const provider = "chatgpt_plan";

const reconnect = HtmlLocator.role("button", { name: "Reconnect" });
const useApi = HtmlLocator.role("button", { name: "Switch to OpenAI API" });
const useClaude = HtmlLocator.role("button", { name: "Switch to Claude plan" });

it.live("only offers to reconnect when no other model is connected", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelDisconnectedNoDeps, { provider, others: [] });

    scene
      .expect(Locator.text("Lumkin can't reply anywhere until you reconnect."))
      .toHaveCount(1)
      .expect(useApi)
      .toBeAbsent()
      .click(reconnect)
      .emitted(ModelDisconnectedEvents.Reconnecting());
  }),
);

it.live("switches to another connected model, and says when that didn't go through", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelDisconnectedNoDeps, {
      provider,
      others: ["openai_api", "claude_plan"],
    });

    scene
      .expect(
        Locator.text(
          "Lumkin can't reply anywhere until you reconnect or switch to your OpenAI API or Claude plan.",
        ),
      )
      .toHaveCount(1)
      .click(useApi)
      .expectExact(UseModel.make({ provider: "openai_api" }))
      .expect(HtmlLocator.role("button", { name: "Switching…" }))
      .toBeDisabled()
      .expect(useClaude)
      .toBeDisabled()
      .expect(reconnect)
      .toBeDisabled()
      .resolve(UseModel, ModelDisconnectedMessage.FailedUse())
      .expect(Locator.text("That didn't go through. Check your connection, and try again."))
      .toHaveCount(1)
      .click(useApi)
      .expectExact(UseModel.make({ provider: "openai_api" }))
      .resolve(UseModel, ModelDisconnectedMessage.SucceededUse());
  }),
);
