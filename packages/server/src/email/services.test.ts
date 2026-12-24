import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const source = join(import.meta.dirname, "..");
const filesIn = (folder: string) =>
  readdirSync(join(source, folder))
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => join(folder, name));

it("keeps every email service's name and ways out of email", () => {
  const naming = filesIn("email").filter((path) =>
    /google|gmail|mcp|outlook|microsoft|icloud|telegram/i.test(
      readFileSync(join(source, path), "utf8"),
    ),
  );

  expect(naming).toEqual([]);
});
