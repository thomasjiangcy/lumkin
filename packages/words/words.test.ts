import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";

import { filesFor, untranslated } from "./files.ts";
import { sources } from "./sources.ts";
import { around, gap } from "./src/around.ts";
import { en } from "./src/en.ts";
import { pluralIn } from "./src/plural.ts";
import { zhHans } from "./src/zh-hans.ts";

const app = "ios/Lumkin/Words/Words.xcstrings";
const written = (words: object, translations: Readonly<Record<string, object>> = {}) => ({
  en: JSON.stringify(words),
  translations: Object.fromEntries(
    Object.entries(translations).map(([language, said]) => [language, JSON.stringify(said)]),
  ),
  inTheApp: Object.keys(translations),
});

it("gives the page, Telegram and the app the words in each language's file; run pnpm words after changing them", () => {
  for (const [path, text] of Object.entries(filesFor(sources))) {
    expect(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), path).toBe(text);
  }
});

it("says the same thing in each language", () => {
  expect(en.failuresResetsInDays({ count: 1 })).toBe("It resets in about 1 day.");
  expect(en.failuresResetsInDays({ count: 3 })).toBe("It resets in about 3 days.");
  expect(zhHans.failuresResetsInDays({ count: 1 })).toBe("用量大约 1 天后重置。");
  expect(zhHans.failuresUnreachable({ service: "Claude" })).toBe("Lumkin 无法连接 Claude。");
});

it("picks the form a language uses for a number", () => {
  const plural = pluralIn("pl");
  const said = [1, 3, 5].map((count) => plural(count, { one: "dzień", few: "dni", other: "dnia" }));

  expect(said).toEqual(["dzień", "dni", "dnia"]);
});

it("puts something other than text where a message leaves a gap for it", () => {
  const link = { to: "settings" };

  expect(around(`Open ${gap}, then try again.`, link)).toEqual([
    "Open ",
    link,
    ", then try again.",
  ]);
});

it("keeps percent signs", () => {
  const files = filesFor(written({ full: "100% full", used: "{name} used 50%" }));

  expect(files[app]).toContain('"100% full"');
  expect(files[app]).toContain('"%1$(name)@ used 50%%"');
});

it("numbers a translation's gaps as English does, whatever order it says them in", () => {
  const files = filesFor(
    written({ sent: "{name} sent {file}" }, { "zh-Hans": { sent: "{file} 来自 {name}" } }),
  );

  expect(files[app]).toContain('"%2$(file)@ 来自 %1$(name)@"');
});

it("says what isn't translated yet in English, and lists it", () => {
  const partly = written(
    { yes: "Yes", days: { one: "{count} day", other: "{count} days" } },
    { "zh-Hans": { yes: "是" }, pl: { days: { one: "{count} dzień", other: "{count} dnia" } } },
  );
  const files = filesFor(partly);

  expect(untranslated(partly)).toEqual([
    "days in zh-Hans.json",
    "yes in pl.json",
    "days (few) in pl.json",
    "days (many) in pl.json",
  ]);
  expect(files["words/src/zh-hans.ts"]).toContain("days: en.days,");
  expect(JSON.parse(files[app] ?? "")).toMatchObject({
    strings: { yes: { localizations: { pl: { stringUnit: { value: "Yes" } } } } },
  });
});

const days = { one: "{count} day", other: "{count} days" };

it.each([
  ["a key English doesn't have", { old: "旧" }, "zh-Hans.json has old, which en.json doesn't"],
  ["a missing gap", { bye: "再见" }, "bye in zh-Hans.json lacks {name}"],
  ["a misspelled gap", { bye: "{name} {nmae}" }, "bye in zh-Hans.json has an unknown {nmae}"],
  ["a number left out", { days: { other: "几天" } }, "days (other) in zh-Hans.json lacks {count}"],
  [
    "a form the language never uses",
    { days: { one: "{count} 天", other: "{count} 天" } },
    "days (one) in zh-Hans.json is never used",
  ],
  ["a form no language has", { days: { other: "{count} 天", lots: "{count} 天" } }, "zh-Hans"],
  ["nothing at all", { bye: "" }, "zh-Hans"],
])("refuses a translation with %s", (_, translation, problem) => {
  expect(() => filesFor(written({ bye: "Bye {name}", days }, { "zh-Hans": translation }))).toThrow(
    problem,
  );
});
