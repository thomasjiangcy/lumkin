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
    {
      text: [
        "*Dinner*",
        "It's *at 7*, _maybe_ ~8~, see the menu (https://example.com/menu) and `code`.",
        "• one\n• *two*",
        "> Said before",
        "```const a = 1;```",
        "*Day: Fri*\nWho: Ana",
      ].join("\n\n"),
    },
  ]);
});

it("splits only what's too long for one message, and leaves nothing out", () => {
  const paragraph = "word ".repeat(400).trim();
  const long = Array.from({ length: 40 }, () => paragraph).join("\n\n");
  const split = parts(long);

  expect(split.length).toBeGreaterThan(1);
  expect(split.map(({ text }) => text).join("\n\n")).toBe(long);
  expect(parts(" ")).toEqual([]);
});

it("opens nooks from up to three buttons, and keeps the links when they don't fit", () => {
  const nook = (id: string) => ({
    name: `Nook ${id}`,
    opens: `Open Nook ${id}`,
    url: `https://home.example/nooks/${id}`,
  });
  const nooks = ["a", "b", "c", "d"].map(nook);
  const linking = (...ids: ReadonlyArray<string>) =>
    ids.map((id) => `[Nook ${id}](${nook(id).url})`).join("\n\n");

  expect(parts(`It's ready.\n\n${linking("a")}`, [], nooks)).toEqual([
    {
      text: "It's ready.\n\nNook a (https://home.example/nooks/a)",
      withButtons: {
        text: "It's ready.",
        links: [{ name: "Nook a", text: "Open Nook a", url: "https://home.example/nooks/a" }],
      },
    },
  ]);
  expect(parts(linking("a"), [], nooks)[0]?.withButtons?.text).toBe("Nook a");
  expect(parts(linking("a", "b", "c"), [], nooks)[0]?.withButtons?.links).toHaveLength(3);
  expect(parts(linking("a", "b", "c", "d"), [], nooks)[0]?.withButtons).toBeUndefined();
  expect(parts(`${"word ".repeat(300)}\n\n${linking("a")}`, [], nooks)[0]?.withButtons).toBe(
    undefined,
  );
});
