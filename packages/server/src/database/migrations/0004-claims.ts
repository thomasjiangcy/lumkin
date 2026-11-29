import type { Migration } from "#database/migrator.ts";

export const claims: Migration = {
  name: "0004_claims",
  statements: [
    // Every claim gets a new id, so a worker can tell that its own is gone.
    `create table claims (
      id integer primary key autoincrement,
      thread_id integer not null unique references threads (id),
      expires_at integer not null
    ) strict`,
  ],
};
