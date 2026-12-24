import type { Migration } from "#database/migrator.ts";

export const setupSections: Migration = {
  name: "0004_setup_sections",
  statements: ["alter table setups add column sections text"],
};
