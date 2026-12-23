import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";

import { filesFor } from "./design.ts";

const at = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");

it("has the values and flame that DESIGN.md and the page have; run pnpm tokens after changing them", () => {
  for (const [name, text] of Object.entries(filesFor(at("../../DESIGN.md")))) {
    expect(at(`Lumkin/Design/${name}`), name).toBe(text);
  }
});

it("takes every colour, font and size on a screen from DESIGN.md", () => {
  const own =
    /\.(?:red|blue|green|gray|orange|yellow|black|white|accentColor)\b|(?:foregroundStyle|tint|fill|background)\(\.(?:primary|secondary|tertiary)|\.font\(\.(?!lumkin)|systemFont|\.(?:padding|cornerRadius)\([^)]*?(?<!\w)\d|spacing: [1-9]/g;
  const found = globSync("Lumkin/**/*.swift", { cwd: import.meta.dirname }).flatMap((path) =>
    [...at(path).matchAll(own)].map(([value]) => `${path}: ${value}`),
  );

  expect(found).toEqual([]);
});
