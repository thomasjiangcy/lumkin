import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { LivePageNoDeps } from "./live-page.ts";
import { CameraMessage, PointCamera } from "./point-camera.ts";
import { WatchBrowser } from "./watch-browser.ts";

const status = HtmlLocator.role("status");
const heading = HtmlLocator.role("heading");
const screen = { width: 1280, height: 900 };
const address = "https://www.example.com/tables?for=2";
const at = { x: 40, y: 80 };
const close = HtmlLocator.role("button", { name: "Follow up close" });
const wholePage = HtmlLocator.role("button", { name: "Show the whole page" });

it.live("says what Lumkin is doing, and follows where it taps", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LivePageNoDeps, { thread: "main", decodes: true });

    scene
      .expectMount(WatchBrowser({ thread: "main" }))
      .expectMount(PointCamera({ screen, spot: null, look: "follow" }))
      .expect(status)
      .toHaveText("Loading")
      .mounted(WatchBrowser, { type: "page", address, doing: "tap", at })
      .mounted(WatchBrowser, { type: "drew" })
      .expectMount(PointCamera({ screen, spot: at, look: "follow" }))
      .expect(heading)
      .toHaveText("example.com")
      .expect(status)
      .toHaveText("Tapping")
      .mounted(WatchBrowser, { type: "page", address, doing: null, at: null })
      .expectMount(PointCamera({ screen, spot: at, look: "follow" }))
      .expect(status)
      .toHaveText("Looking at the page")
      .mounted(WatchBrowser, { type: "working", working: false })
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
      .expectMount(PointCamera({ screen, spot: { x: 640, y: 450 }, look: "follow" }))
      .mounted(PointCamera, CameraMessage.Framed({ isClose: true, canZoom: true }))
      .click(wholePage)
      .expectMount(PointCamera({ screen, spot: { x: 640, y: 450 }, look: "whole" }))
      .mounted(PointCamera, CameraMessage.LookedAround())
      .expectMount(PointCamera({ screen, spot: { x: 640, y: 450 }, look: "own" }))
      .click(close)
      .expectMount(PointCamera({ screen, spot: { x: 640, y: 450 }, look: "follow" }));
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
