import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const src = join(import.meta.dirname, "../..");
const allowed = [
  /^node:/,
  /^effect(\/|$)/,
  /^\.\/\d{4}-/,
  /^#database\/(migrator|uuid)\.ts$/,
  /^#control\/control\.ts$/,
  /^#member\/member\.ts$/,
];

it("runs a migration on nothing that can change after its release", () => {
  const borrowed = ["database", "control", "nooks"].flatMap((folder) => {
    const migrations = join(src, folder, "migrations");

    return readdirSync(migrations)
      .filter((file) => /^\d{4}-/.test(file))
      .flatMap((file) =>
        [...readFileSync(join(migrations, file), "utf8").matchAll(/from "([^"]+)"/g)]
          .map(([, from = ""]) => from)
          .filter((from) => !allowed.some((one) => one.test(from)))
          .map((from) => `${folder}/${file}: ${from}`),
      );
  });

  expect(borrowed).toEqual([]);
});
