import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ConnectTelegram,
  DeclineTelegramAsks,
  LinkLapses,
  PairTelegram,
  TelegramAskMessage,
  TelegramAskEvents,
  TelegramAskNoDeps,
} from "./telegram-ask.ts";

const props = {
  id: "ask-call-telegram",
  thread: 3,
  toolCallIds: ["call-telegram"],
  bot: null,
  paired: false,
  reconnecting: false,
};
const link = "https://t.me/lumkin_home_bot?start=Zx8mQ2";
const expiresAt = 1_800_000_000_000;

const tokenBox = HtmlLocator.placeholder("Bot token");
const connect = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });

it.live(
  "asks for a bot's token, and says it's connected once Telegram takes it, if the owner is paired",
  () =>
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
        .resolve(ConnectTelegram, TelegramAskMessage.SucceededConnectTelegram({ paired: true }))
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

const openTelegram = HtmlLocator.role("link", { name: "Open Telegram" });

it.live("goes on to pairing once the bot is connected", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, props);

    scene
      .type(tokenBox, "123:right")
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right" }))
      .resolve(ConnectTelegram, TelegramAskMessage.SucceededConnectTelegram({ paired: false }))
      .expectExact(PairTelegram.make({}))
      .expect(Locator.text("Pair your Telegram account"))
      .toHaveCount(1)
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({
          username: "lumkin_home_bot",
          link,
          expiresAt,
        }),
      )
      .expectMount(LinkLapses({ expiresAt }))
      .expect(openTelegram)
      .toHaveAttribute("href", link)
      .expect(HtmlLocator.role("link", { name: "@lumkin_home_bot" }))
      .toHaveAttribute("href", link)
      .click(openTelegram)
      .expect(Locator.text("This card closes once Lumkin hears from you."))
      .toHaveCount(1);
  }),
);

it.live("pairs straight away when the bot was connected before", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, { ...props, bot: "lumkin_home_bot" });

    scene
      .expectExact(PairTelegram.make({}))
      .expect(Locator.text("Pair your Telegram account"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("button", { name: "Open Telegram" }))
      .toBeDisabled()
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({ username: "lumkin_home_bot", link, expiresAt }),
      )
      .expectMount(LinkLapses({ expiresAt }))
      .expect(openTelegram)
      .toHaveAttribute("href", link);
  }),
);

it.live("gets a new link when one expires, and says so if it was opened", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, { ...props, bot: "lumkin_home_bot" });

    scene
      .expectExact(PairTelegram.make({}))
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({
          username: "lumkin_home_bot",
          link,
          expiresAt,
        }),
      )
      .expectMount(LinkLapses({ expiresAt }))
      .click(openTelegram)
      .mounted(LinkLapses)
      .expectExact(PairTelegram.make({}))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That link expired before Telegram heard from you. Open the new one.")
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({
          username: "lumkin_home_bot",
          link: `${link}2`,
          expiresAt,
        }),
      )
      .expectMount(LinkLapses({ expiresAt }))
      .expect(openTelegram)
      .toHaveAttribute("href", `${link}2`)
      .click(openTelegram)
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent();
  }),
);

it.live("offers to try again when no link came back", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, { ...props, bot: "lumkin_home_bot" });

    scene
      .expectExact(PairTelegram.make({}))
      .resolve(PairTelegram, TelegramAskMessage.FailedPairTelegram())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(HtmlLocator.role("button", { name: "Try again" }))
      .expectExact(PairTelegram.make({}))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({ username: "lumkin_home_bot", link, expiresAt }),
      )
      .expectMount(LinkLapses({ expiresAt }));
  }),
);

it.live("replaces a paired bot, and asks the owner to start the new one", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, {
      ...props,
      bot: "lumkin_home_bot",
      paired: true,
    });
    const replace = HtmlLocator.role("button", { name: "Replace" });

    scene
      .expect(Locator.text("Replace your Telegram bot"))
      .toHaveCount(1)
      .expect(Locator.text("@lumkin_home_bot"))
      .toHaveCount(1)
      .type(tokenBox, "456:new")
      .click(replace)
      .expectExact(ConnectTelegram.make({ token: "456:new" }))
      .expect(HtmlLocator.role("button", { name: "Replacing…" }))
      .toBeDisabled()
      .resolve(ConnectTelegram, TelegramAskMessage.SucceededConnectTelegram({ paired: false }))
      .expectExact(PairTelegram.make({}))
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({
          username: "lumkin_family_bot",
          link,
          expiresAt,
        }),
      )
      .expectMount(LinkLapses({ expiresAt }))
      .expect(Locator.text("Start your new bot"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("link", { name: "@lumkin_family_bot" }))
      .toHaveAttribute("href", link);
  }),
);

it.live("connects a refused bot again, and cancels without declining anything", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TelegramAskNoDeps, {
      ...props,
      bot: "lumkin_home_bot",
      paired: true,
      reconnecting: true,
    });

    scene
      .expect(Locator.text("Telegram stopped accepting its token", { exact: false }))
      .toHaveCount(1)
      .expect(HtmlLocator.role("button", { name: "Not now" }))
      .toBeAbsent()
      .click(HtmlLocator.role("button", { name: "Cancel" }))
      .emitted(TelegramAskEvents.Cancelled())
      .type(tokenBox, "123:revoked")
      .click(HtmlLocator.role("button", { name: "Connect" }))
      .expectExact(ConnectTelegram.make({ token: "123:revoked" }))
      .resolve(ConnectTelegram, TelegramAskMessage.SucceededConnectTelegram({ paired: true }))
      .expect(HtmlLocator.role("status"))
      .toHaveText("Connected");
  }),
);
