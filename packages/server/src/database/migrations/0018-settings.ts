import type { Migration } from "#database/migrator.ts";

export const settings: Migration = {
  name: "0018_settings",
  statements: [
    // One of the owner's settings, as JSON. A setting with no row is at its default.
    `create table settings (
      key text primary key,
      value text not null,
      changed_at integer not null
    ) strict`,
  ],
};
