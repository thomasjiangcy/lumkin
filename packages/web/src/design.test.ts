import { globSync, readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";

import { designIn, problemsIn, stylesheet, tokensIn } from "../design.ts";
import { ink, paper } from "#components/qr-code.ts";

const at = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const tokens = tokensIn(at("../../../DESIGN.md"));

const sources = (pattern: string) =>
  globSync(pattern, { cwd: import.meta.dirname }).filter((path) => !path.startsWith("workbench"));

it("has the tokens that DESIGN.md describes; run pnpm tokens after changing it", () => {
  expect(at("tokens.css")).toBe(stylesheet(tokens));
});

it("draws codes to scan in the light colours, whatever the theme", () => {
  const { colors } = designIn(at("../../../DESIGN.md"));
  const light = Object.fromEntries(colors.map(({ name, day }) => [name, day]));

  expect({ paper, ink }).toEqual({ paper: light["surface"], ink: light["ink"] });
});

it("takes every colour, text size, space, corner and timing from DESIGN.md", () => {
  const styles = sources("**/*.css").filter((path) => !["tokens.css", "fonts.css"].includes(path));
  const set = [...styles, ...sources("**/*.ts")].flatMap((path) =>
    [...at(path).matchAll(/(--[\w-]+)(?=["']?\s*[:,\]])/g)].map(([name]) => name),
  );
  const known = new Set([...tokens.map(([name]) => name), ...set]);

  expect(
    styles.flatMap((path) => problemsIn(at(path), known).map((problem) => `${path}: ${problem}`)),
  ).toEqual([]);
});

it("has one way to paste a key, so the fields and the words under them line up everywhere", () => {
  const overAWebsite = "pages/live/typed-fields.ts";

  expect(
    sources("**/*.ts")
      .filter((path) => !path.endsWith(".test.ts") && path !== overAWebsite)
      .filter((path) => /"password"|Kept encrypted/.test(at(path))),
  ).toEqual(["thread/components/ask.ts"]);
});

it("closes nothing with allow-discrete, because Safari hides a dialog at once", () => {
  expect(sources("**/*.css").filter((path) => at(path).includes("allow-discrete"))).toEqual([]);
});

it("catches a value that isn't in DESIGN.md, and says what to use", () => {
  const css = `.card {
    padding: 1px 0.875rem;
    margin: calc(-1 * var(--space-8)) 0;
    border-radius: 12px;
    color: #ff0000;
    transition: opacity 220ms var(--ease);

    .note { color: var(--ink-3); font-size: var(--text-note); }
    .field::placeholder { color: var(--ink-3); }
    .odd { color: var(--ink-9); }
  }`;

  expect(problemsIn(css, new Set(tokens.map(([name]) => name)))).toEqual([
    "color: var(--ink-3) is too faint for words. Use var(--ink-2).",
    "color: var(--ink-3) is too faint for words. Use var(--placeholder).",
    "color: var(--ink-9) uses --ink-9, which doesn't exist.",
    "padding: 1px 0.875rem should use a space, such as var(--space-8).",
    "border-radius: 12px should use a corner, such as var(--corner-control).",
    "color: #ff0000 should use a colour from DESIGN.md.",
    "transition: opacity 220ms var(--ease) should use a duration, such as var(--time-change).",
  ]);
});
