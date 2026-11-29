import type { Migration } from "#database/migrator.ts";

export const mainThread: Migration = {
  name: "0010_main_thread",
  statements: [
    // Made here, so that there is always a main thread. SQL may not read the clock, so it starts
    // when the migration before this one was applied.
    "insert into threads (main, created_at) select 1, max(applied_at) from migrations",
  ],
};
