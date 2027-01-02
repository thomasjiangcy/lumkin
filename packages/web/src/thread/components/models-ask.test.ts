import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { DeclineAsk } from "./ask.ts";
import { ModelCard, ModelCardEvents } from "./model-card.ts";
import {
  ListModels,
  ModelsAskMessage,
  ModelsAskNoDeps,
  ReadChosen,
  SaveMain,
  ShowConnected,
} from "./models-ask.ts";

const props = { id: "ask-call-models", thread: "main" as const, toolCallId: "call-models" };
const asked = { thread: props.thread, toolCallId: props.toolCallId };
const button = (name: string) => HtmlLocator.role("button", { name });
const option = (name: string) => HtmlLocator.role("radio", { name });
const alert = HtmlLocator.role("alert");

const model = (name: string, label: string, usualEffort: "low" | "medium" | null = null) => ({
  name,
  label,
  usualEffort,
  efforts: null,
});
const sonnet = model("claude-sonnet-5-6", "Claude Sonnet 5.6", "medium");
const opus = model("claude-opus-5-6", "Claude Opus 5.6");
const sol = model("gpt-6.2-sol", "GPT-6.2 Sol", "low");
const main = { provider: "claude_plan" as const, model: sonnet, effort: null };
const available = [
  { provider: "claude_plan" as const, models: [opus] },
  { provider: "chatgpt_plan" as const, models: [sol] },
];

const opened = Effect.map(HtmlScene.make(ModelsAskNoDeps, props), (scene) =>
  scene
    .expectExact(ReadChosen.make(), ListModels.make())
    .resolve(ReadChosen, ModelsAskMessage.GotChosen({ main }))
    .resolve(ListModels, ModelsAskMessage.GotAvailable({ available })),
);

const mainRow = button("Main model Claude Sonnet 5.6, on your Claude plan");

it.live("changes the model and how hard it thinks together, once it's saved", () =>
  Effect.gen(function* () {
    (yield* opened)
      .expect(button("Save"))
      .toBeDisabled()
      .click(mainRow)
      .expect(option("Claude Sonnet 5.6"))
      .toHaveAttributes({ "aria-checked": "true" })
      .click(option("GPT-6.2 Sol"))
      .click(button("Main model GPT-6.2 Sol, on your ChatGPT plan"))
      .click(button("How hard it thinks Low, the usual for GPT-6.2 Sol"))
      .expect(option("Low Usual for this model"))
      .toHaveAttributes({ "aria-checked": "true" })
      .click(option("Extra high"))
      .expect(button("Main model GPT-6.2 Sol at extra high, on your ChatGPT plan"))
      .toHaveCount(1)
      .click(button("Save"))
      .expectExact(
        SaveMain.make({ provider: "chatgpt_plan", name: "gpt-6.2-sol", effort: "xhigh", asked }),
      )
      .expect(button("Saving…"))
      .toBeDisabled()
      .resolve(SaveMain, ModelsAskMessage.Saved())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Saved");
  }),
);

it.live("keeps the choice when the model doesn't answer, and says nothing has changed", () =>
  Effect.gen(function* () {
    (yield* opened)
      .click(mainRow)
      .click(option("Claude Opus 5.6"))
      .click(button("Save"))
      .resolve(SaveMain, ModelsAskMessage.Refused())
      .expect(alert)
      .toHaveText("Claude Opus 5.6 didn't answer, so nothing has changed.")
      .expect(button("Main model Claude Opus 5.6, on your Claude plan"))
      .toHaveCount(1)
      .click(button("Main model Claude Opus 5.6, on your Claude plan"))
      .click(option("Claude Sonnet 5.6"))
      .expect(button("Save"))
      .toBeDisabled();
  }),
);

it.live("comes back to the models once another provider is connected, with its models", () =>
  Effect.gen(function* () {
    const openAi = { provider: "openai_api" as const, models: [model("gpt-6-luna", "GPT-6 Luna")] };

    (yield* opened)
      .click(button("Connect another provider"))
      .childEmit(ModelCard, "connect", ModelCardEvents.Left())
      .expect(mainRow)
      .toHaveCount(1)
      .click(button("Connect another provider"))
      .childEmit(ModelCard, "connect", ModelCardEvents.Connected())
      .expectExact(ShowConnected.make())
      .resolve(ShowConnected, ModelsAskMessage.ShowedConnected())
      .resolve(ReadChosen, ModelsAskMessage.GotChosen({ main }))
      .resolve(ListModels, ModelsAskMessage.GotAvailable({ available: [...available, openAi] }))
      .click(mainRow)
      .expect(option("GPT-6 Luna"))
      .toHaveCount(1);
  }),
);

it.live("shows a few models of each provider first, and finds one in a long list", () =>
  Effect.gen(function* () {
    const long = Array.from({ length: 13 }, (_, n) => model(`gpt-5.${n}`, `GPT-5.${n}`));

    (yield* opened)
      .click(button("Connect another provider"))
      .childEmit(ModelCard, "connect", ModelCardEvents.Connected())
      .resolve(ShowConnected, ModelsAskMessage.ShowedConnected())
      .resolve(ReadChosen, ModelsAskMessage.GotChosen({ main }))
      .resolve(
        ListModels,
        ModelsAskMessage.GotAvailable({
          available: [...available, { provider: "openai_api", models: long }],
        }),
      )
      .click(mainRow)
      .expect(option("GPT-5.3"))
      .toBeAbsent()
      .type(HtmlLocator.role("textbox", { name: "Find a model" }), "5.12")
      .expect(HtmlLocator.role("radio"))
      .toHaveCount(1)
      .type(HtmlLocator.role("textbox", { name: "Find a model" }), "")
      .click(button("Show all 13"))
      .expect(option("GPT-5.12"))
      .toHaveCount(1);
  }),
);

it.live("says when it can't be read, and can be put away", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ModelsAskNoDeps, props);

    scene
      .resolve(ListModels, ModelsAskMessage.FailedAvailable())
      .resolve(ReadChosen, ModelsAskMessage.FailedRead())
      .click(button("Try again"))
      .expectExact(ReadChosen.make(), ListModels.make())
      .resolve(ReadChosen, ModelsAskMessage.GotChosen({ main }))
      .resolve(ListModels, ModelsAskMessage.GotAvailable({ available }))
      .click(button("Not now"))
      .expectExact(DeclineAsk.make(asked))
      .resolve(DeclineAsk, false)
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);
