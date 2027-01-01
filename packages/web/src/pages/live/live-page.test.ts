import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { LivePageNoDeps } from "./live-page.ts";
import { CameraMessage, PointCamera } from "./point-camera.ts";
import { AskBrowser, HideKeyboard, UsePage } from "./use-page.ts";
import { WatchBrowser } from "./watch-browser.ts";

const status = HtmlLocator.role("status");
const heading = HtmlLocator.role("heading");
const screen = { width: 1280, height: 900 };
const address = "https://www.example.com/tables?for=2";
const at = { x: 40, y: 80 };
const theirs = { taken: false, canGoBack: false };
const close = HtmlLocator.role("button", { name: "Follow up close" });
const wholePage = HtmlLocator.role("button", { name: "Show the whole page" });

it.live("says what Lumkin is doing, and follows where it taps", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: "main", decodes: true });

    scene
      .expectMount(WatchBrowser({ thread: "main" }))
      .expectMount(PointCamera({ screen, spot: null, look: "follow", typingAbove: null }))
      .expect(status)
      .toHaveText("Loading")
      .mounted(WatchBrowser, { type: "page", address, doing: "tap", at, ...theirs })
      .mounted(WatchBrowser, { type: "drew" })
      .expectMount(PointCamera({ screen, spot: at, look: "follow", typingAbove: null }))
      .expect(heading)
      .toHaveText("example.com")
      .expect(status)
      .toHaveText("Tapping")
      .mounted(WatchBrowser, { type: "page", address, doing: null, at: null, ...theirs })
      .expectMount(PointCamera({ screen, spot: at, look: "follow", typingAbove: null }))
      .expect(status)
      .toHaveText("Looking at the page")
      .mounted(WatchBrowser, { type: "working", working: false, needsYou: false })
      .expect(status)
      .toHaveText("The page is still open")
      .mounted(WatchBrowser, { type: "lost" })
      .expect(status)
      .toHaveText("Reconnecting")
      .mounted(WatchBrowser, { type: "closed" })
      .expect(status)
      .toHaveText("The page is closed.Back to Lumkin");
  }),
);

it.live("goes between the whole page and up close, and lets them look around", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: "main", decodes: true });

    scene
      .expectMount(WatchBrowser({ thread: "main" }))
      .expect(close)
      .toBeAbsent()
      .mounted(PointCamera, CameraMessage.Framed({ isClose: false, canZoom: true }))
      .click(close)
      .expectMount(
        PointCamera({ screen, spot: { x: 640, y: 450 }, look: "follow", typingAbove: null }),
      )
      .mounted(PointCamera, CameraMessage.Framed({ isClose: true, canZoom: true }))
      .click(wholePage)
      .expectMount(
        PointCamera({ screen, spot: { x: 640, y: 450 }, look: "whole", typingAbove: null }),
      )
      .mounted(PointCamera, CameraMessage.LookedAround())
      .expectMount(
        PointCamera({ screen, spot: { x: 640, y: 450 }, look: "own", typingAbove: null }),
      )
      .click(close)
      .expectMount(
        PointCamera({ screen, spot: { x: 640, y: 450 }, look: "follow", typingAbove: null }),
      );
  }),
);

it.live("lets them take over, and hand it back", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: "main", decodes: true });
    const button = (name: string) => HtmlLocator.role("button", { name });
    const page = { type: "page", address, doing: null, at: null } as const;

    scene
      .expectMount(WatchBrowser({ thread: "main" }))
      .expectMount(PointCamera({ screen, spot: null, look: "follow", typingAbove: null }))
      .expect(button("Take over"))
      .toBeDisabled()
      .mounted(WatchBrowser, { ...page, ...theirs })
      .mounted(WatchBrowser, { type: "drew" })
      .click(button("Take over"))
      .expectExact(AskBrowser.make({ ask: "take-over" }))
      .resolve(AskBrowser, Component.noop)
      .expect(status)
      .toHaveText("Taking over")
      .mounted(WatchBrowser, { ...page, taken: true, canGoBack: true })
      .expectMount(UsePage({ screen, fields: [] }))
      .expectMount(PointCamera({ screen, spot: null, look: "fill", typingAbove: null }))
      .expect(status)
      .toHaveText("You're in controlLumkin can't see this page")
      .click(button("Go back a page"))
      .expectExact(AskBrowser.make({ ask: "back" }))
      .resolve(AskBrowser, Component.noop)
      .mounted(UsePage, { typingAbove: 300, isKeyboardUp: true })
      .expectMount(PointCamera({ screen, spot: null, look: "fill", typingAbove: 300 }))
      .expect(button("Go back a page"))
      .toBeAbsent()
      .click(button("Hide the keyboard"))
      .expectExact(HideKeyboard.make())
      .resolve(HideKeyboard, undefined)
      .click(button("Done"))
      .expectExact(AskBrowser.make({ ask: "hand-back" }))
      .resolve(AskBrowser, Component.noop)
      .mounted(WatchBrowser, { ...page, ...theirs })
      .expect(status)
      .toHaveText("Looking at the page")
      .click(button("Take over"))
      .expectExact(AskBrowser.make({ ask: "take-over" }))
      .resolve(AskBrowser, Component.noop);
  }),
);

it.live("goes back to the thread it came from, and says when the browser is too old", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: uuid(4), decodes: false });

    scene
      .expect(Locator.tag("canvas"))
      .toBeAbsent()
      .expect(status)
      .toHaveText("Update your browser to watch.Back to Lumkin")
      .expect(Locator.attr("href", `/?thread=${uuid(4)}`))
      .toHaveCount(2);
  }),
);

it.live("puts them in control at once when they came because Lumkin needs them", () =>
  Effect.gen(function* () {
    const page = { type: "page", address, doing: null, at: null, taken: false } as const;
    const turn = { type: "working", working: false } as const;
    const takeOver = AskBrowser.make({ ask: "take-over" });
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: "main", decodes: true });

    scene
      .mounted(WatchBrowser, { ...page, canGoBack: false })
      .mounted(WatchBrowser, { ...turn, needsYou: true })
      .mounted(WatchBrowser, { type: "drew" })
      .expectExact(takeOver)
      .resolve(AskBrowser, Component.noop)
      .expectMount(PointCamera({ screen, spot: null, look: "follow", typingAbove: null }))
      .mounted(WatchBrowser, { ...page, taken: true, canGoBack: false })
      .mounted(UsePage, { typingAbove: null, isKeyboardUp: false })
      .mounted(WatchBrowser, { ...page, canGoBack: false })
      .expect(status)
      .toHaveText("Lumkin needs you here")
      .mounted(WatchBrowser, { ...turn, needsYou: false })
      .expect(status)
      .toHaveText("The page is still open");
  }),
);

it.live("waits while Lumkin opens the page again, then puts them in control", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: "main", decodes: true });

    scene
      .mounted(WatchBrowser, { type: "reopening" })
      .expect(status)
      .toHaveText("Opening the page again")
      .expectMount(PointCamera({ screen, spot: null, look: "follow", typingAbove: null }))
      .mounted(WatchBrowser, { type: "working", working: true, needsYou: false })
      .mounted(WatchBrowser, { type: "drew" })
      .mounted(WatchBrowser, { type: "working", working: false, needsYou: true })
      .expectExact(AskBrowser.make({ ask: "take-over" }))
      .resolve(AskBrowser, Component.noop);
  }),
);
