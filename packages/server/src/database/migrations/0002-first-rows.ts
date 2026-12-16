import type { Migration } from "#database/migrator.ts";

export const firstRows: Migration = {
  name: "0002_first_rows",
  statements: [
    // Made here, so that there is always a main thread and an owner. SQL may not read the clock, so
    // they start when the migration before this one was applied. The owner has no name until Lumkin
    // learns it.
    "insert into threads (main, created_at) select 1, max(applied_at) from migrations",
    "insert into people (owner, created_at) select 1, max(applied_at) from migrations",
  ],
};
