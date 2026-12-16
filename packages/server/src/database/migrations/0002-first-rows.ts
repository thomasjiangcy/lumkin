import type { Migration } from "#database/migrator.ts";

export const firstRows: Migration = {
  name: "0002_first_rows",
  statements: [
    "insert into threads (main, created_at) select 1, max(applied_at) from migrations",
    "insert into people (owner, created_at) select 1, max(applied_at) from migrations",
  ],
};
