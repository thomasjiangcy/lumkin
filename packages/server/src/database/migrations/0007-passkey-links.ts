import type { Migration } from "#database/migrator.ts";

export const passkeyLinks: Migration = {
  name: "0007_passkey_links",
  statements: [
    // One-time links that let whoever opens them register a passkey. Only the SHA-256 of each
    // link's token is kept, so a copy of the database lets no one in.
    `create table passkey_links (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
  ],
};
