import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import {
  ConnectTelegram,
  DeclineTelegramAsk,
  PairTelegram,
  ReadTelegramStatus,
  TelegramAskMessage,
  TelegramAskEvents,
  TelegramAskNoDeps,
} from "./telegram-ask.ts";
import { Lapses } from "./ask.ts";

const props = {
  id: "ask-call-telegram",
  thread: uuid(3),
  toolCallId: "call-telegram",
  reconnecting: null,
};

const opened = (bot: string | null = null, paired = false, largeFiles = false) =>
  Effect.map(HtmlScene.make(TelegramAskNoDeps, props), (scene) =>
    scene.expectExact(ReadTelegramStatus.make({})).resolve(
      ReadTelegramStatus,
      TelegramAskMessage.SucceededReadTelegramStatus({
        bot,
        paired,
        largeFiles,
        groupPrivacy: false,
      }),
    ),
  );
const link = "https://t.me/lumkin_home_bot?start=Zx8mQ2";
const expiresAt = 1_800_000_000_000;

const tokenBox = HtmlLocator.placeholder("Bot token");
const connect = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });

it.live(
  "asks for a bot's token, and says it's connected once Telegram takes it, if the owner is paired",
  () =>
    Effect.gen(function* () {
      const scene = yield* opened();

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
        .resolve(
          ConnectTelegram,
          TelegramAskMessage.SucceededConnectTelegram({
            username: "lumkin_home_bot",
            paired: true,
            groupPrivacy: false,
          }),
        )
        .expect(HtmlLocator.role("status"))
        .toHaveText("Connected")
        .expect(tokenBox)
        .toHaveValue("");
    }),
);

it.live("says when Telegram didn't answer, or the token didn't reach Lumkin", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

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

const largeFiles = HtmlLocator.role("button", { name: "Download files over 20 MB Optional" });
const idBox = HtmlLocator.placeholder("App api_id");
const hashBox = HtmlLocator.placeholder("App api_hash");
const hash = "6f1c09b2e4a87d3355c0e1f7a9b4d220";

it.live("takes the key for large files along with the bot's token, when the owner opens that", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    scene
      .type(tokenBox, "123:right")
      .expect(largeFiles)
      .toHaveAttribute("aria-expanded", "false")
      .expect(idBox)
      .toBeAbsent()
      .click(largeFiles)
      .expect(largeFiles)
      .toHaveAttribute("aria-expanded", "true")
      .expect(HtmlLocator.role("link", { name: "Open my.telegram.org" }))
      .toHaveAttribute("href", "https://my.telegram.org/apps")
      .type(idBox, "28409l7")
      .expect(connect)
      .toBeDisabled()
      .type(hashBox, hash)
      .click(connect)
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Telegram didn't accept that key. Copy both again from my.telegram.org.")
      .type(idBox, " 2840917 ")
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right", app: { id: 2840917, hash } }))
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.FailedConnectTelegram({ failure: "key-refused" }),
      )
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Telegram didn't accept that key. Copy both again from my.telegram.org.")
      .click(largeFiles)
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right" }))
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.SucceededConnectTelegram({
          username: "lumkin_home_bot",
          paired: true,
          groupPrivacy: false,
        }),
      );
  }),
);

it.live("doesn't offer large files again once they're on", () =>
  Effect.gen(function* () {
    const scene = yield* opened("lumkin_home_bot", true, true);

    scene.expect(largeFiles).toBeAbsent();
  }),
);

it.live("goes on without Telegram when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    scene
      .click(notNow)
      .expectExact(DeclineTelegramAsk.make({ thread: uuid(3), toolCallId: "call-telegram" }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineTelegramAsk, TelegramAskMessage.SucceededDeclineTelegramAsk());
  }),
);

const openTelegram = HtmlLocator.role("link", { name: "Open Telegram" });

it.live("goes on to pairing once the bot is connected", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    scene
      .type(tokenBox, "123:right")
      .click(connect)
      .expectExact(ConnectTelegram.make({ token: "123:right" }))
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.SucceededConnectTelegram({
          username: "lumkin_home_bot",
          paired: false,
          groupPrivacy: false,
        }),
      )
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
      .expectMount(Lapses({ expiresAt }))
      .expect(openTelegram)
      .toHaveAttribute("href", link)
      .expect(HtmlLocator.role("link", { name: "@lumkin_home_bot" }))
      .toHaveAttribute("href", link)
      .click(openTelegram)
      .expect(Locator.text("This card closes once Lumkin hears from you."))
      .toHaveCount(1);
  }),
);

it.live("says how to use it in groups when Telegram wouldn't change that itself", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    scene
      .type(tokenBox, "123:right")
      .click(connect)
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.SucceededConnectTelegram({
          username: "lumkin_home_bot",
          paired: false,
          groupPrivacy: true,
        }),
      )
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({ username: "lumkin_home_bot", link, expiresAt }),
      )
      .expectMount(Lapses({ expiresAt }))
      .expect(
        Locator.text(
          "To use it in groups too, send /setprivacy to BotFather, pick @lumkin_home_bot, then Disable.",
        ),
      )
      .toHaveCount(1);
  }),
);

it.live("pairs straight away when the bot was connected before", () =>
  Effect.gen(function* () {
    const scene = yield* opened("lumkin_home_bot");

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
      .expectMount(Lapses({ expiresAt }))
      .expect(openTelegram)
      .toHaveAttribute("href", link);
  }),
);

it.live("gets a new link when one expires, and says so if it was opened", () =>
  Effect.gen(function* () {
    const scene = yield* opened("lumkin_home_bot");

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
      .expectMount(Lapses({ expiresAt }))
      .click(openTelegram)
      .mounted(Lapses)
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
      .expectMount(Lapses({ expiresAt }))
      .expect(openTelegram)
      .toHaveAttribute("href", `${link}2`)
      .click(openTelegram)
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent();
  }),
);

it.live("offers to try again when no link came back", () =>
  Effect.gen(function* () {
    const scene = yield* opened("lumkin_home_bot");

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
      .expectMount(Lapses({ expiresAt }));
  }),
);

it.live("replaces a paired bot, and asks the owner to start the new one", () =>
  Effect.gen(function* () {
    const scene = yield* opened("lumkin_home_bot", true);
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
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.SucceededConnectTelegram({
          username: "lumkin_family_bot",
          paired: false,
          groupPrivacy: false,
        }),
      )
      .expectExact(PairTelegram.make({}))
      .resolve(
        PairTelegram,
        TelegramAskMessage.SucceededPairTelegram({
          username: "lumkin_family_bot",
          link,
          expiresAt,
        }),
      )
      .expectMount(Lapses({ expiresAt }))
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
      reconnecting: "lumkin_home_bot",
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
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.SucceededConnectTelegram({
          username: "lumkin_home_bot",
          paired: true,
          groupPrivacy: false,
        }),
      )
      .expect(HtmlLocator.role("status"))
      .toHaveText("Connected");
  }),
);

it.live("names the bot while its link is still on the way", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    scene
      .type(tokenBox, "123:right")
      .click(connect)
      .resolve(
        ConnectTelegram,
        TelegramAskMessage.SucceededConnectTelegram({
          username: "lumkin_home_bot",
          paired: false,
          groupPrivacy: false,
        }),
      )
      .resolve(PairTelegram, TelegramAskMessage.FailedPairTelegram())
      .expect(
        Locator.text(
          "Open @lumkin_home_bot and tap Start, so Lumkin knows which Telegram account is yours.",
        ),
      )
      .toHaveCount(1);
  }),
);
