import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { DeclineAsk } from "./ask.ts";
import { HandOverAskNoDeps } from "./hand-over-ask.ts";

it.live("opens the page they're needed on, or goes on without them", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(HandOverAskNoDeps, {
      id: "ask-call",
      thread: "main",
      toolCallId: "call",
      title: "Sign in to example.com",
      reason: "To book a table for Friday.",
    });
    const notNow = HtmlLocator.role("button", { name: "Not now" });

    scene
      .expect(HtmlLocator.role("link", { name: "Open the page" }))
      .toHaveAttribute("href", "/live/main")
      .click(notNow)
      .expectExact(DeclineAsk.make({ thread: "main", toolCallId: "call" }))
      .resolve(DeclineAsk, false)
      .expect(HtmlLocator.role("alert"))
      .toExist()
      .click(notNow)
      .expectExact(DeclineAsk.make({ thread: "main", toolCallId: "call" }))
      .resolve(DeclineAsk, true)
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent();
  }),
);
