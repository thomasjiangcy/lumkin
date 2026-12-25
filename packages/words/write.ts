import { writeFileSync } from "node:fs";

import { filesFor, untranslated } from "./files.ts";
import { sources } from "./sources.ts";

for (const [path, text] of Object.entries(filesFor(sources))) {
  writeFileSync(new URL(`../${path}`, import.meta.url), text);
}

const left = untranslated(sources);

if (left.length > 0) {
  console.log(["Not translated yet:", ...left].join("\n  "));
}
