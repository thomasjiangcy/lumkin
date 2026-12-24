import { expect, it } from "vitest";

import { changes, render } from "./sections.ts";

const role = { name: "Role", text: "Be brief." };
const telegram = { name: "Telegram", text: "Through @lumkin_bot." };
const tools = {
  name: "Tools for scripts",
  text: "Call these in a script.",
  items: { "email.search": "email.search(from)", "email.read": "email.read(thread)" },
};

it("writes the sections in order, each under its name", () => {
  expect(render([role, tools, telegram])).toBe(
    [
      "# Role\nBe brief.",
      "# Tools for scripts\nCall these in a script.\nemail.search(from)\nemail.read(thread)",
      "# Telegram\nThrough @lumkin_bot.",
    ].join("\n\n"),
  );
});

it("says only what changed, down to one item", () => {
  expect(changes([role, tools], [role, tools])).toBe("");
  expect(
    changes(
      [role, tools, telegram],
      [
        role,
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
  expect(changes([role], [role, tools])).toBe(render([tools]));
  expect(changes([role, tools], [{ ...role, text: "Be kind." }, tools])).toBe("# Role\nBe kind.");
});

it("doesn't call a new order a change", () => {
  expect(changes([role, telegram], [telegram, role])).toBe("");
});
