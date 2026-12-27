import type { Language } from "@lumkin/words/languages.ts";
import { language } from "#words.ts";

const typed = "textarea, .ask-key";

const hasUnsent = () =>
  document.querySelector("[data-unsent]") !== null ||
  [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(typed)].some(
    ({ value }) => value !== "",
  );

export const followLanguage = (chosen: Language) => {
  if (chosen !== language && !hasUnsent()) {
    location.reload();
  }
};
