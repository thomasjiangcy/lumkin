import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { SpokenWords } from "./spoken-words.ts";

it.live("shows what was said, folding it when it's long", () =>
  Effect.gen(function* () {
    const more = HtmlLocator.role("button", { name: "Show all" });
    const short = yield* HtmlScene.make(SpokenWords, { words: "Dinner at seven?", note: null });
    const long = yield* HtmlScene.make(SpokenWords, {
      words: "And the cake. ".repeat(20),
      note: null,
    });

    short.expect(Locator.text("Dinner at seven?")).toHaveCount(1).expect(more).toBeAbsent();
    long
      .expect(more)
      .toHaveAttribute("aria-expanded", "false")
      .click(more)
      .expect(HtmlLocator.role("button", { name: "Show less" }))
      .toHaveAttribute("aria-expanded", "true");
  }),
);
