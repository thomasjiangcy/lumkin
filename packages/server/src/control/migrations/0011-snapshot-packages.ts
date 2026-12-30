import type { Migration } from "#database/migrator.ts";

export const snapshotPackages: Migration = {
  name: "0011_snapshot_packages",
  statements: [
    `create table snapshot_packages (
      id text primary key,
      snapshot_id text not null references snapshots (id),
      manager text not null,
      name text not null,
      member_id text not null references members (id),
      removed_by text references members (id),
      removed_at integer,
      created_at integer not null
    ) strict`,
    `create unique index snapshot_packages_by_name on snapshot_packages (snapshot_id, manager, name)
      where removed_at is null`,
    "create index snapshot_packages_by_member on snapshot_packages (member_id)",
    "create index snapshot_packages_by_remover on snapshot_packages (removed_by)",
  ],
};
