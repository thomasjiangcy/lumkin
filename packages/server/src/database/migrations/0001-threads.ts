import type { Migration } from "#database/migrator.ts";

export const threads: Migration = {
  name: "0001_threads",
  statements: [
    // Only what is fixed when a thread starts. What happens in it is in its events.
    `create table threads (
      id integer primary key autoincrement,
      created_at integer not null
    ) strict`,
  ],
};
