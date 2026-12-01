import type { Migration } from "#database/migrator.ts";

export const secrets: Migration = {
  name: "0011_secrets",
  statements: [
    // Each value encrypted with AES-256-GCM, under a key kept outside the database.
    `create table secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict`,
  ],
};
