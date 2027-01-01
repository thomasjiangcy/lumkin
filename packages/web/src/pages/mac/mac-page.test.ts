import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { Follow, MacPage } from "./mac-page.ts";
import { OpenThread } from "#pages/open-thread.ts";

const button = (name: string) => HtmlLocator.role("button", { name });

it.live("offers the download, then opens the app at this Lumkin", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(MacPage, { origin: "https://lumkin.example.com" });

    scene
      .click(button("Download"))
      .expectExact(
        Follow.make({
          url: "https://github.com/thomasjiangcy/lumkin/releases/latest/download/Lumkin.dmg",
        }),
      )
      .resolve(Follow, Component.noop)
      .click(button("Open Lumkin"))
      .expectExact(Follow.make({ url: "lumkin://connect?server=https%3A%2F%2Flumkin.example.com" }))
      .resolve(Follow, Component.noop)
      .click(button("Continue in browser"))
      .expectExact(OpenThread.make())
      .resolve(OpenThread, Component.noop);
  }),
);
