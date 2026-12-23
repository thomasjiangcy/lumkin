import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { Folds, LongWords, mayFold } from "./long-words.ts";

const showAll = HtmlLocator.role("button", { name: "Show all" });
const showLess = HtmlLocator.role("button", { name: "Show less" });

it.live("folds words once they turn out too tall, and unfolds them", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(LongWords, { words: "And the cake. ".repeat(80) });

    scene
      .expectMount(Folds())
      .expect(showAll)
      .toBeAbsent()
      .mounted(Folds, true)
      .expect(showAll)
      .toHaveAttribute("aria-expanded", "false")
      .click(showAll)
      .expect(showLess)
      .toHaveAttribute("aria-expanded", "true")
      .click(showLess)
      .expect(showAll)
      .toHaveAttribute("aria-expanded", "false")
      .mounted(Folds, false)
      .expect(showAll)
      .toBeAbsent();
  }),
);

it("measures only words that could be too tall", () => {
  expect(mayFold("Dinner at seven?")).toBe(false);
  expect(mayFold(Array(9).fill("Milk").join("\n"))).toBe(false);
  expect(mayFold(Array(14).fill("Milk").join("\n"))).toBe(true);
  expect(mayFold("And the cake. ".repeat(15))).toBe(true);
});
