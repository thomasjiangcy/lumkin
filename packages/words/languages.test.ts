import { expect, it } from "@effect/vitest";

import { languageFor, localeFor } from "./src/languages.ts";

it("picks the first language it speaks, whatever the region", () => {
  expect(languageFor(["zh-CN"])).toBe("zh-Hans");
  expect(languageFor(["zh"])).toBe("zh-Hans");
  expect(languageFor(["zh-Hans-SG"])).toBe("zh-Hans");
  expect(languageFor(["en-SG"])).toBe("en");
  expect(languageFor(["fr-FR", "zh-CN", "en"])).toBe("zh-Hans");
  expect(languageFor(["zh-TW", "en"])).toBe("en");
  expect(languageFor(["zh-HK"])).toBe(null);
  expect(languageFor(["zh-TW", "zh", "en-US", "en"])).toBe("en");
  expect(languageFor(["zh-CN", "zh", "en"])).toBe("zh-Hans");
  expect(languageFor(["", "*", "not a language"])).toBe(null);
});

it("writes dates in the chosen language, the way the reader's region does", () => {
  expect(localeFor("en", "en-GB")).toBe("en-GB");
  expect(localeFor("zh-Hans", "en-SG")).toBe("zh-Hans-SG-u-hc-h12");
  expect(localeFor("en", "zh-CN")).toBe("en-CN-u-hc-h23");
  expect(localeFor("en", "de")).toBe("en-DE-u-hc-h23");
});
