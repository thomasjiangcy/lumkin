import { readFileSync, writeFileSync } from "node:fs";

import { stylesheet, tokensIn } from "./design.ts";

const design = readFileSync(new URL("../../DESIGN.md", import.meta.url), "utf8");

writeFileSync(new URL("src/tokens.css", import.meta.url), stylesheet(tokensIn(design)));
