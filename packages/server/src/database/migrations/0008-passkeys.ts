import type { Migration } from "#database/migrator.ts";

export const passkeys: Migration = {
  name: "0008_passkeys",
  statements: [
    // The owner's passkeys. Only public keys, so nothing here lets anyone in.
    `create table passkeys (
      credential_id text primary key,
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict`,
  ],
};
