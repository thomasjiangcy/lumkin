import { readFileSync, writeFileSync } from "node:fs";

import { filesFor } from "./files.ts";

const words = readFileSync(new URL("en.json", import.meta.url), "utf8");

for (const [path, text] of Object.entries(filesFor(words))) {
  writeFileSync(new URL(`../${path}`, import.meta.url), text);
}
