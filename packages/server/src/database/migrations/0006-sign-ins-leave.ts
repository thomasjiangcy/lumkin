import type { Migration } from "#database/migrator.ts";

export const signInsLeave: Migration = {
  name: "0006_sign_ins_leave",
  statements: ["drop table passkey_links", "drop table passkeys", "drop table sessions"],
};
