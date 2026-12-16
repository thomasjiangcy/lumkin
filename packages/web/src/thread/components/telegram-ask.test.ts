import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ConnectTelegram,
  DeclineTelegramAsks,
  TelegramAskMessage,
  TelegramAskNoDeps,
} from "./telegram-ask.ts";

const props = { id: "ask-call-telegram", thread: 3, toolCallIds: ["call-telegram"] };

const tokenBox = HtmlLocator.placeholder("Bot token");
const connect = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });

it.live("asks for a bot's token, and says it's connected once Telegram takes it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, props);

    scene
      .expect(Locator.text("Connect Telegram"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("link", { name: "Open BotFather" }))
      .toHaveAttribute("href", "https://t.me/BotFather")
      .expect(connect)
      .toBeDisabled()
      .type(tokenBox, "123:wrong")
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:wrong" }))
      .expect(HtmlLocator.role("button", { name: "Connecting…" }))
      .toBeDisabled()
      .expect(tokenBox)
      .toBeDisabled()
      .resolve(ConnectTelegram, TelegramAskMessage.FailedConnectTelegram({ failure: "refused" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Telegram didn't accept that token. Copy it again from BotFather.")
      .expect(tokenBox)
      .toHaveValue("123:wrong")
      .type(tokenBox, "123:right")
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right" }))
      .resolve(ConnectTelegram, TelegramAskMessage.SucceededConnectTelegram())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Connected")
      .expect(tokenBox)
      .toHaveValue("");
  }),
);

it.live("says when Telegram didn't answer, or the token didn't reach Lumkin", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, props);

    scene
      .type(tokenBox, "123:right")
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right" }))
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.FailedConnectTelegram({ failure: "unavailable" }),
      )
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Telegram didn't answer. Try again in a moment.")
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right" }))
      .resolve(ConnectTelegram, TelegramAskMessage.FailedConnectTelegram({ failure: "failed" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);

it.live("goes on without Telegram when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, props);

    scene
      .click(notNow)
      .expectExact(DeclineTelegramAsks.make({ thread: 3, toolCallIds: ["call-telegram"] }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineTelegramAsks, TelegramAskMessage.SucceededDeclineTelegramAsks());
  }),
);
