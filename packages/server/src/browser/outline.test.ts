import { expect, it } from "@effect/vitest";

import { outlineOf, refsOfSecrets } from "./outline.ts";

it("keeps the words and what can be used, without the boxes around them", () => {
  expect(
    outlineOf([
      {
        role: "generic",
        ref: "e1",
        children: [
          { role: "heading", level: 1, name: "Tables", ref: "e2" },
          { role: "generic", ref: "e3", children: [{ role: "paragraph", text: "Pick a time." }] },
          { role: "textbox", name: "Name", placeholder: "Your name", ref: "e4" },
          { role: "checkbox", name: "Outside", checked: true, ref: "e5" },
          { role: "generic", text: "Friday", ref: "e6", cursor: "pointer" },
          {
            role: "list",
            children: [
              {
                role: "listitem",
                children: [{ role: "link", name: "Menu", url: "/menu", ref: "e7" }],
              },
              {
                role: "listitem",
                children: ["Open until ten", { role: "button", name: "Call", ref: "e8" }],
              },
              { role: "listitem", children: [] },
            ],
          },
          {
            role: "table",
            children: [
              {
                role: "row",
                children: [
                  { role: "cell", text: "19:00" },
                  { role: "cell", name: "2 left" },
                ],
              },
            ],
          },
        ],
      },
    ]),
  ).toBe(
    [
      'heading 1 "Tables"',
      "Pick a time.",
      'textbox "Name" [e4] placeholder "Your name"',
      'checkbox "Outside" [e5] checked',
      "generic [e6]: Friday",
      '- link "Menu" [e7] /menu',
      "-",
      "  Open until ten",
      '  button "Call" [e8]',
      "table",
      "  19:00 | 2 left",
    ].join("\n"),
  );
});

it("cuts an address that's too long to be worth reading", () => {
  const line = outlineOf([{ role: "link", name: "Ad", url: `/x?${"a".repeat(5000)}`, ref: "e1" }]);

  expect(line).toHaveLength('link "Ad" [e1] '.length + 201);
  expect(line).toMatch(/a…$/);
});

it("leaves out what they typed into a secret field, and says where it is", () => {
  const page = [
    {
      role: "generic",
      ref: "e1",
      children: [
        { role: "textbox", name: "Email", text: "ada@example.com", ref: "e2" },
        { role: "textbox", name: "Password", text: "hunter22", ref: "e3" },
      ],
    },
  ];
  const secrets = new Set(["hunter22"]);

  expect(outlineOf(page, secrets)).toBe(
    'textbox "Email" [e2]: ada@example.com\ntextbox "Password" [e3]: (hidden)',
  );
  expect(refsOfSecrets(page, secrets)).toEqual(["e3"]);
});
