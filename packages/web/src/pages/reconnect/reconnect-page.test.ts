import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { ModelCard, ModelCardEvents } from "#thread/components/model-card.ts";
import {
  ModelDisconnected,
  ModelDisconnectedEvents,
} from "#thread/components/model-disconnected.ts";
import { TelegramAsk, TelegramAskEvents } from "#thread/components/telegram-ask.ts";
import { NotificationsAsk, NotificationsAskEvents } from "#thread/components/notifications-ask.ts";
import { WhatsAppAsk, WhatsAppAskEvents } from "#thread/components/whatsapp-ask.ts";
import { ReconnectPageNoDeps } from "./reconnect-page.ts";

const plan = { kind: "model", provider: "chatgpt_plan", refused: true } as const;
const bot = { kind: "telegram", account: "lumkin_bot", canReconnect: true, refused: true } as const;
const reconnect = HtmlLocator.role("button", { name: "Reconnect" });

const page = HtmlLocator.role("main");

it.live("keeps the card once it's connected again, and tells the app it's done", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "telegram" });

    scene
      .loaded("connections", [bot])
      .expect(page)
      .toHaveAttribute("data-done", false)
      .loaded("connections", [{ ...bot, refused: false }])
      .expect(reconnect)
      .toExist()
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("waits until a new bot is paired", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "telegram" });

    scene
      .loaded("connections", [bot])
      .click(reconnect)
      .loaded("connections", [])
      .expect(page)
      .toHaveAttribute("data-done", false)
      .loaded("connections", [{ ...bot, account: "new_bot", refused: false }])
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("is done when pairing a new bot is left for later", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "telegram" });

    scene
      .loaded("connections", [bot])
      .click(reconnect)
      .loaded("connections", [])
      .childEmit(TelegramAsk, "telegram-reconnect", TelegramAskEvents.Cancelled())
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("says why WhatsApp stopped, and links a number again unless Lumkin is too old", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "whatsapp" });
    const number = { kind: "whatsapp", account: "+15550000001", canReconnect: true } as const;
    const said = (text: string) => Locator.text(text, { exact: false });

    scene
      .loaded("connections", [{ ...number, problem: "outdated" }])
      .expect(said("Update Lumkin"))
      .toHaveCount(1)
      .expect(reconnect)
      .toBeAbsent()
      .loaded("connections", [{ ...number, canReconnect: false, problem: "blocked" }])
      .expect(said("until whoever runs it"))
      .toHaveCount(1)
      .expect(reconnect)
      .toBeAbsent()
      .loaded("connections", [{ ...number, problem: "blocked" }])
      .expect(said("WhatsApp blocked Lumkin's number."))
      .toHaveCount(1)
      .click(reconnect)
      .loaded("connections", [])
      .expect(page)
      .toHaveAttribute("data-done", false)
      .childEmit(WhatsAppAsk, "whatsapp-reconnect", WhatsAppAskEvents.Cancelled())
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("waits for a model's sign-in even if another failure hides the first", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "model" });

    scene
      .loaded("connections", [plan])
      .childEmit(
        ModelDisconnected,
        "model-disconnected-chatgpt_plan",
        ModelDisconnectedEvents.Reconnecting(),
      )
      .loaded("connections", [{ ...plan, refused: false }])
      .expect(page)
      .toHaveAttribute("data-done", false)
      .childEmit(ModelCard, "model", ModelCardEvents.Connected())
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("leaves reconnecting to whoever runs the bot", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "telegram" });

    scene
      .loaded("connections", [{ ...bot, canReconnect: false }])
      .expect(HtmlLocator.role("alert"))
      .toExist()
      .expect(reconnect)
      .toBeAbsent();
  }),
);

it.live("waits for Apple's key, whatever else is connected", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "notifications" });

    scene
      .loaded("connections", [plan])
      .expect(page)
      .toHaveAttribute("data-done", false)
      .childEmit(NotificationsAsk, "notifications", NotificationsAskEvents.Connected())
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("signs in to the Google account that stopped, one after another", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "google" });
    const google = (account: string, refused = true) =>
      ({ kind: "google", account, refused }) as const;
    const signIn = HtmlLocator.role("link", { name: "Sign in with Google" });

    scene
      .loaded("connections", [google("ana@example.com"), google("bo@example.com")])
      .expect(Locator.text("ana@example.com is disconnected"))
      .toExist()
      .expect(signIn)
      .toHaveAttribute("href", "/connections/google/start?account=ana%40example.com")
      .loaded("connections", [google("ana@example.com", false), google("bo@example.com")])
      .expect(Locator.text("bo@example.com is disconnected"))
      .toExist()
      .expect(page)
      .toHaveAttribute("data-done", false)
      .loaded("connections", [google("ana@example.com", false), google("bo@example.com", false)])
      .expect(page)
      .toHaveAttribute("data-done");
  }),
);

it.live("shows nothing for what still works", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ReconnectPageNoDeps, { kind: "transcription" });

    scene.loaded("connections", [plan, bot]).expect(page).toHaveText("");
  }),
);
