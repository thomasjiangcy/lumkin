import { capital } from "@lumkin/words/capital.ts";

export const labelFor = (name: string) =>
  name
    .replace(/(?<=-\d{1,2})-(?=\d{1,2}(-|$))/g, ".")
    .split("-")
    .map(capital)
    .join(" ")
    .replace(/^Gpt (?=\d)/, "GPT-")
    .replace(/^Gpt /, "GPT ");
