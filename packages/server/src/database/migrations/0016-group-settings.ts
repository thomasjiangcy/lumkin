import type { Migration } from "#database/migrator.ts";

export const groupSettings: Migration = {
  name: "0016_group_settings",
  statements: [
    `create table group_settings (
      external_thread_id text not null references external_threads (id),
      key text not null,
      value text not null,
      changed_at integer not null,
      primary key (external_thread_id, key)
    ) strict`,
  ],
};
