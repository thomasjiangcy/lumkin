import type { Migration } from "#database/migrator.ts";

export const claims: Migration = {
  name: "0003_claims",
  statements: [
    // Every claim gets a new id, so a worker can tell that its own is gone.
    `create table claims (
      id integer primary key autoincrement,
      conversation_id integer not null unique,
      expires_at integer not null
    ) strict`,
  ],
};
