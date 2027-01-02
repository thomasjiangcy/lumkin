import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";

const source = fileURLToPath(new URL("..", import.meta.url));

const files = readdirSync(source, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".ts") || file.endsWith("SKILL.md"))
  .map((file) => ({ file, text: readFileSync(`${source}/${file}`, "utf8") }));

const wordsIn = (folder: string, words: RegExp) =>
  files.flatMap(({ file, text }) =>
    file.startsWith(folder) ? [...text.matchAll(words)].map(([, word]) => word ?? "") : [],
  );

it("names only tools that exist, wherever the model is told to use one", () => {
  const tools = new Set(
    ["tools/", "work/tools.ts"].flatMap((folder) => wordsIn(folder, /^ +name: "([a-z_]+)",$/gmu)),
  );

  expect(tools).toContain("calendar__list_events");
  expect(wordsIn("skills/", /\b(nook__[a-z]+)\b/gu)).toContain("nook__look");
  expect(
    wordsIn("", /\b([a-z]+__[a-z]+(?:_[a-z]+)*)\b/gu).filter((name) => !tools.has(name)),
  ).toEqual([]);
});
