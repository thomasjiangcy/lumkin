import { expect, it } from "@effect/vitest";

import { quoteIn } from "./quotes.ts";

it("reads the part of a message someone chose to reply to", () => {
  expect(quoteIn({ quote: { text: "at seven", position: 10, is_manual: true } })).toBe("at seven");
  expect(quoteIn({ text: "Hi" })).toBeUndefined();
});

it("reads a part chosen from a table, which comes in pieces", () => {
  const rich_texts = [
    "Cash: ",
    { type: "bold", text: ["S$", { type: "italic", text: "5" }] },
    { type: "custom_emoji", custom_emoji_id: "1", alternative_text: "💵" },
  ];

  expect(quoteIn({ quote: { text: "", position: 0, rich_texts } })).toBe("Cash: S$5");
  expect(quoteIn({ quote: { text: "", position: 0 } })).toBeUndefined();
});
