import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { OpenOutside, OpenOutsidePage } from "./open-outside-page.ts";

it.live("opens the nook in their browser when it can't open in Telegram", () =>
  Effect.gen(function* () {
    const url = "https://lumkin.example/nooks/7";
    const scene = yield* HtmlScene.make(OpenOutsidePage, { url, opens: "nook" });

    scene
      .click(HtmlLocator.role("button", { name: "Open browser" }))
      .expectExact(OpenOutside.make({ url }))
      .resolve(OpenOutside, undefined);
  }),
);

it.live("sends a guest to the Telegram app, as their browser can't tell who they are", () =>
  Effect.gen(function* () {
    const url = "https://lumkin.example/nooks/7";
    const scene = yield* HtmlScene.make(OpenOutsidePage, { url, opens: "nook-in-app" });

    scene.expect(HtmlLocator.role("button")).toBeAbsent();
  }),
);
