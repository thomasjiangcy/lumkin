import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { filesFor } from "./design.ts";

const design = readFileSync(join(import.meta.dirname, "../../DESIGN.md"), "utf8");

for (const [name, text] of Object.entries(filesFor(design))) {
  const path = join(import.meta.dirname, "Lumkin/Design", name);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
