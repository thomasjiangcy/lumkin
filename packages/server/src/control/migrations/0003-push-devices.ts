import type { Migration } from "#database/migrator.ts";

export const pushDevices: Migration = {
  name: "0003_push_devices",
  statements: [
    `create table push_devices (
      session_id text primary key,
      token text not null unique,
      app text not null,
      team text not null,
      sandbox integer not null check (sandbox in (0, 1)),
      key text not null,
      created_at integer not null
    ) strict`,
    "alter table new_sign_ins add column notified_at integer",
  ],
};
