import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const source = join(import.meta.dirname, "..");
const filesIn = (folder: string) =>
  readdirSync(join(source, folder))
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => join(folder, name));

it("keeps every calendar service's name and ways out of the calendar", () => {
  const naming = [...filesIn("calendar"), "tools/calendar.ts"].filter((path) =>
    /google|goog-|gmail|googleapis|hangouts|outlook|microsoft|icloud|telegram/i.test(
      readFileSync(join(source, path), "utf8"),
    ),
  );

  expect(naming).toEqual([]);
});
