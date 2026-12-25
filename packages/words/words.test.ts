import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";

import { filesFor } from "./files.ts";
import { around, gap } from "./src/around.ts";

const at = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

it("gives the page, Telegram and the app the words in en.json; run pnpm words after changing them", () => {
  for (const [path, text] of Object.entries(filesFor(at("en.json")))) {
    expect(at(`../${path}`), path).toBe(text);
  }
});

it("puts something other than text where a message leaves a gap for it", () => {
  const link = { to: "settings" };

  expect(around(`Open ${gap}, then try again.`, link)).toEqual([
    "Open ",
    link,
    ", then try again.",
  ]);
});

it("keeps percent signs, and gaps that only one of the forms has", () => {
  const files = filesFor(
    JSON.stringify({
      full: "100% full",
      used: "{name} used 50%",
      left: { one: "{name} left {count} file", other: "{count} files left" },
    }),
  );
  const catalog = files["ios/Lumkin/Words/Words.xcstrings"];

  expect(catalog).toContain('"100% full"');
  expect(catalog).toContain('"%1$(name)@ used 50%%"');
  expect(catalog).toContain('"%1$(name)@ left %2$(count)lld file"');
  expect(catalog).toContain('"%2$(count)lld files left"');
  expect(files["words/src/en.ts"]).toContain("{ readonly name: string; readonly count: number }");
});
