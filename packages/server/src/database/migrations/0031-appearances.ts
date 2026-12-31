import type { Migration } from "#database/migrator.ts";

export const appearances: Migration = {
  name: "0031_appearances",
  statements: [
    `create table appearances (
      kind text primary key,
      name text,
      colour text,
      changed_at integer not null
    ) strict`,
  ],
};
