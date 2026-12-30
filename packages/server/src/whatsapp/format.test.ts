import { expect, it } from "@effect/vitest";

import { parts } from "./format.ts";

it("writes Markdown the way WhatsApp does", () => {
  expect(
    parts(
      [
        "# Dinner",
        "It's **at 7**, _maybe_ ~~8~~, see [the menu](https://example.com/menu) and `code`.",
        "- one\n- **two**",
        "> Said before",
        "```ts\nconst a = 1;\n```",
        "| Day | Who |\n| --- | --- |\n| Fri | Ana |",
      ].join("\n\n"),
    ),
  ).toEqual([
    [
      "*Dinner*",
      "It's *at 7*, _maybe_ ~8~, see the menu (https://example.com/menu) and `code`.",
      "• one\n• *two*",
      "> Said before",
      "```const a = 1;```",
      "*Day: Fri*\nWho: Ana",
    ].join("\n\n"),
  ]);
});

it("splits only what's too long for one message, and leaves nothing out", () => {
  const paragraph = "word ".repeat(400).trim();
  const long = Array.from({ length: 40 }, () => paragraph).join("\n\n");
  const split = parts(long);

  expect(split.length).toBeGreaterThan(1);
  expect(split.join("\n\n")).toBe(long);
  expect(parts(" ")).toEqual([]);
});
