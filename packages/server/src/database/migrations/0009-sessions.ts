import type { Migration } from "#database/migrator.ts";

export const sessions: Migration = {
  name: "0009_sessions",
  statements: [
    // Signed-in browsers. Only the SHA-256 of each session's token is kept, as for setup links.
    `create table sessions (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
  ],
};
