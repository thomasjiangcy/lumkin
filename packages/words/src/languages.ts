import type { Language as ApiLanguage } from "@lumkin/api/languages.ts";

import { en, type Words } from "./en.ts";
import { zhHans } from "./zh-hans.ts";

export type Language = typeof ApiLanguage.Type;

export const wordsIn: Readonly<Record<Language, Words>> = { en, "zh-Hans": zhHans };

const languages: ReadonlyArray<Language> = ["en", "zh-Hans"];

const localeOf = (tag: string) => {
  try {
    return new Intl.Locale(tag).maximize();
  } catch {
    return null;
  }
};

export const languageFor = (wanted: ReadonlyArray<string>): Language | null => {
  for (const [index, tag] of wanted.entries()) {
    const locale = localeOf(tag);

    if (wanted.slice(0, index).some((before) => before.startsWith(`${tag}-`))) {
      continue;
    }
    const found = languages.find((language) => {
      const ours = new Intl.Locale(language).maximize();

      return ours.language === locale?.language && ours.script === locale.script;
    });

    if (found !== undefined) {
      return found;
    }
  }
  return null;
};

export const localeFor = (language: Language, usual: string) => {
  if (languageFor([usual]) === language) {
    return usual;
  }
  const region = localeOf(usual)?.region;
  const { hourCycle } = new Intl.DateTimeFormat(usual, { hour: "numeric" }).resolvedOptions();

  return [language, region, "u-hc", hourCycle].filter((part) => part !== undefined).join("-");
};
