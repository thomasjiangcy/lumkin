import type { Migration } from "#database/migrator.ts";

export const notified: Migration = {
  name: "0013_notified",
  statements: ["alter table threads add column notified_up_to integer"],
};
