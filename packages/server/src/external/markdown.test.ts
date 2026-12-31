import { expect, it } from "@effect/vitest";

import { parts as onTelegram } from "#telegram/format.ts";
import { parts as onWhatsApp } from "#whatsapp/format.ts";
import { literally } from "./markdown.ts";

const report = [
  "*Weekly report* & more",
  "# 12 open, 3 _late_ <b>",
  "",
  "- Ana: 4",
  "  - late: 1",
  "+ Ben: 2",
  "1. first",
  "2) second",
  "---",
  "a | b",
  "=====",
  "x   y  &amp; `z` ~~q~~ [l](u) \\n",
  "> https://planner.example.com/a_b_c?x=1&y=*2*",
  "",
  "",
  "done",
].join("\n");
const plainly = (text: string) => text.replaceAll("\u00a0", " ");
const without = report.replace("\n\n\n", "\n\n");

it("shows what a script printed as it was printed", () => {
  expect(onTelegram(literally(report)).map(({ plain }) => plainly(plain))).toEqual([without]);
  expect(onWhatsApp(literally(report)).map(({ text }) => plainly(text))).toEqual([without]);
});
