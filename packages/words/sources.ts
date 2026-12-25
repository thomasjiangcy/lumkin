import { readFileSync } from "node:fs";

const at = (language: string) => readFileSync(new URL(`${language}.json`, import.meta.url), "utf8");

export const sources = {
  en: at("en"),
  translations: { "zh-Hans": at("zh-Hans") },
  inTheApp: ["zh-Hans"],
};
