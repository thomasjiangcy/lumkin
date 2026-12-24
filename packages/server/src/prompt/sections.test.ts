import { expect, it } from "vitest";

import { changes, render } from "./sections.ts";

const identity = { name: "Identity", text: "Be brief." };
const telegram = { name: "Telegram", text: "Through @lumkin_bot." };
const tools = {
  name: "Tools for scripts",
  text: "Call these in a script.",
  items: { "email.search": "email.search(from)", "email.read": "email.read(thread)" },
};

it("writes the sections in order, each under its name", () => {
  expect(render([identity, tools, telegram])).toBe(
    [
      "# Identity\nBe brief.",
      "# Tools for scripts\nCall these in a script.\nemail.search(from)\nemail.read(thread)",
      "# Telegram\nThrough @lumkin_bot.",
    ].join("\n\n"),
  );
});

it("says only what changed, down to one item", () => {
  expect(changes([identity, tools], [identity, tools])).toBe("");
  expect(
    changes(
      [identity, tools, telegram],
      [
        identity,
        {
          ...tools,
          items: {
            "email.read": "email.read(thread, limit)",
            "email.update": "email.update(thread)",
          },
        },
      ],
    ),
  ).toBe(
    [
      "No longer applies: Telegram",
      [
        "# Tools for scripts",
        "No longer available: email.search",
        "New:",
        "email.update(thread)",
        "Changed:",
        "email.read(thread, limit)",
      ].join("\n"),
    ].join("\n\n"),
  );
});

it("gives a new section, or new text, in full", () => {
  expect(changes([identity], [identity, tools])).toBe(render([tools]));
  expect(changes([identity, tools], [{ ...identity, text: "Be kind." }, tools])).toBe(
    "# Identity\nBe kind.",
  );
});

it("doesn't call a new order a change", () => {
  expect(changes([identity, telegram], [telegram, identity])).toBe("");
});
