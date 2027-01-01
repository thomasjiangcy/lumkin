import type { Migration } from "#database/migrator.ts";

export const sessionPasskeys: Migration = {
  name: "0013_session_passkeys",
  statements: [
    "alter table passkeys add column unconfirmed integer check (unconfirmed = 1)",
    `alter table sessions add column passkey_id text
      references passkeys (credential_id) on delete set null`,
    "create index sessions_by_passkey on sessions (passkey_id)",
  ],
};
