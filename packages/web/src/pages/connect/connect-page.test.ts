import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { ModelCard, ModelCardEvents } from "#thread/components/model-card.ts";
import { SearchAsk, SearchAskEvents } from "#thread/components/search-ask.ts";
import { ConnectPageNoDeps } from "./connect-page.ts";

const status = HtmlLocator.role("status");
const origin = "https://lumkin.example";
const carryingOn = "Lumkin is carrying on where you asked. You can close this page.";

it.live("says Google is connected once another account is added", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectPageNoDeps, { name: "google", origin });

    scene
      .loaded("state", { _tag: "google", clientSaved: true, accounts: 1 })
      .expect(status)
      .toBeAbsent()
      .loaded("state", { _tag: "google", clientSaved: true, accounts: 1 })
      .expect(status)
      .toBeAbsent()
      .loaded("state", { _tag: "google", clientSaved: true, accounts: 2 })
      .expect(status)
      .toHaveText(`Google is connected${carryingOn}`);
  }),
);

it.live("says Telegram is connected once a new bot is paired", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectPageNoDeps, { name: "telegram", origin });

    scene
      .loaded("state", { _tag: "telegram", bot: "oldbot", paired: true })
      .loaded("state", { _tag: "telegram", bot: "newbot", paired: false })
      .expect(status)
      .toBeAbsent()
      .loaded("state", { _tag: "telegram", bot: "newbot", paired: true })
      .expect(status)
      .toHaveText(`Telegram is connected${carryingOn}`);
  }),
);

it.live("says web search is connected when its card connects", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectPageNoDeps, { name: "search", origin });

    scene
      .loaded("state", { _tag: "search", connected: false })
      .childEmit(SearchAsk, SearchAskEvents.Connected())
      .expect(status)
      .toHaveText(`Web search is connected${carryingOn}`);
  }),
);

it.live("says the model is connected when another provider is", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectPageNoDeps, { name: "model", origin });

    scene
      .loaded("state", { _tag: "model", providers: ["chatgpt_plan"] })
      .loaded("state", { _tag: "model", providers: ["chatgpt_plan", "claude_plan"] })
      .expect(status)
      .toHaveText(`Your model is connected${carryingOn}`);
  }),
);

it.live("says the model is connected when its card connects", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConnectPageNoDeps, { name: "model", origin });

    scene
      .loaded("state", { _tag: "model", providers: ["chatgpt_plan"] })
      .childEmit(ModelCard, ModelCardEvents.Connected())
      .expect(status)
      .toHaveText(`Your model is connected${carryingOn}`);
  }),
);
