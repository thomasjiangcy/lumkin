import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { MacPage } from "./mac-page.ts";
import { OpenThread } from "#pages/open-thread.ts";

const link = (name: string) => HtmlLocator.role("link", { name });
const inBrowser = HtmlLocator.role("button", { name: "Continue in browser" });

it.live("offers the download, then opens the app at this Lumkin", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(MacPage, { origin: "https://lumkin.example.com" });

    scene
      .expect(link("Download"))
      .toHaveAttribute(
        "href",
        "https://github.com/thomasjiangcy/lumkin/releases/latest/download/Lumkin.dmg",
      )
      .click(link("Download"))
      .expect(link("Open Lumkin"))
      .toHaveAttribute("href", "lumkin://connect?server=https%3A%2F%2Flumkin.example.com")
      .click(inBrowser)
      .expectExact(OpenThread.make())
      .resolve(OpenThread, Component.noop);
  }),
);
