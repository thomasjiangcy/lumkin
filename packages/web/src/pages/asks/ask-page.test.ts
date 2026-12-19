import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { AskPageNoDeps } from "./ask-page.ts";

const status = HtmlLocator.role("status");
const props = { id: 7, origin: "https://lumkin.example" };
const open = {
  thread: 3,
  asks: [{ toolCallId: "call_1", kind: "search", ranOut: false }],
} as const;

it.live("says it's done once the ask it showed is answered", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AskPageNoDeps, props);

    scene
      .loaded("ask", open)
      .expect(status)
      .toBeAbsent()
      .loaded("ask", null)
      .expect(status)
      .toHaveText("DoneLumkin is carrying on where you asked. You can close this page.");
  }),
);

it.live("says an ask that's already answered is", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AskPageNoDeps, props);

    scene
      .loaded("ask", null)
      .expect(status)
      .toHaveText("This was already answeredYou can close this page.");
  }),
);
