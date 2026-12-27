import { languageFor, localeFor, wordsIn } from "@lumkin/words/languages.ts";

declare const document: { readonly documentElement: { readonly lang: string } } | undefined;

const served = typeof document === "undefined" ? "en" : document.documentElement.lang;

export const language = languageFor([served]) ?? "en";

export const words = wordsIn[language];

export const locale = localeFor(language, Intl.DateTimeFormat().resolvedOptions().locale);
