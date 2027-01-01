import type { Migration } from "#database/migrator.ts";

export const passkeyDevices: Migration = {
  name: "0014_passkey_devices",
  statements: [
    "alter table passkeys add column device text",
    "alter table passkeys add column last_used_at integer",
  ],
};
