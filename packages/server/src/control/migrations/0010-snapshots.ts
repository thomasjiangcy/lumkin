import type { Migration } from "#database/migrator.ts";

export const snapshots: Migration = {
  name: "0010_snapshots",
  statements: [
    `create table snapshots (
      id text primary key,
      name text not null,
      os text not null,
      member_id text references members (id),
      removed_at integer,
      created_at integer not null
    ) strict`,
    `create unique index snapshots_by_name on snapshots (coalesce(member_id, ''), name)
      where removed_at is null`,
    "create index snapshots_by_member on snapshots (member_id)",
    `insert into snapshots (id, name, os, created_at) values
      ('68d7f76d-b95d-4c1d-9576-eafabadb3830', 'lumkin-workspace', 'linux', unixepoch() * 1000),
      ('ee30a230-fc90-4911-8548-4c11eeae6ca0', 'lumkin-base', 'linux', unixepoch() * 1000)`,
    `create table snapshot_images (
      id text primary key,
      snapshot_id text not null references snapshots (id),
      machine_id text references machines (id),
      format text not null,
      arch text not null,
      recipe_hash text not null,
      state text not null,
      failure text,
      size_bytes integer,
      built_at integer,
      changed_at integer not null,
      removed_at integer,
      created_at integer not null
    ) strict`,
    "create index snapshot_images_by_snapshot on snapshot_images (snapshot_id)",
    `create index snapshot_images_by_machine on snapshot_images (machine_id)
      where removed_at is null`,
  ],
};
