import type { Migration } from "#database/migrator.ts";

export const machines: Migration = {
  name: "0004_machines",
  statements: [
    `create table machines (
      id integer primary key autoincrement,
      name text not null,
      public_key blob not null unique check (length(public_key) = 32),
      os text not null check (os in ('macos', 'linux', 'windows')),
      os_version text not null,
      arch text not null check (arch in ('arm64', 'x64')),
      version text not null,
      last_seen_at integer not null,
      removed_at integer,
      created_at integer not null
    ) strict`,
    "create unique index machines_by_name on machines (name) where removed_at is null",
    `create trigger removed_machines_never_change before update on machines
      when old.removed_at is not null begin
      select raise(abort, 'a removed machine never changes');
    end`,
    `create trigger machines_are_kept before delete on machines begin
      select raise(abort, 'machines are never deleted');
    end`,
  ],
};
