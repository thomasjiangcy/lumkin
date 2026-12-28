import type { Migration } from "#database/migrator.ts";

export const nooks: Migration = {
  name: "0004_nooks",
  statements: [
    `create table nooks (
      id text primary key,
      owner_id text not null references members (id),
      name text not null,
      identifier text not null,
      about text not null,
      scene text not null,
      keep_updated text not null default '',
      changed_at integer,
      deleted_at integer,
      created_at integer not null
    ) strict`,
    "create index nooks_by_owner on nooks (owner_id)",
    "create unique index nooks_by_name on nooks (owner_id, name) where deleted_at is null",
    "create unique index nooks_by_identifier on nooks (owner_id, identifier) where deleted_at is null",
    `create table nook_access (
      nook_id text not null references nooks (id),
      member_id text not null references members (id),
      level text not null check (level in ('see', 'use', 'change')),
      created_at integer not null,
      primary key (nook_id, member_id)
    ) strict`,
    "create index nook_access_by_member on nook_access (member_id)",
    `create table nook_groups (
      nook_id text not null references nooks (id),
      provider text not null,
      external_id text not null,
      level text not null check (level in ('see', 'use')),
      created_at integer not null,
      primary key (nook_id, provider, external_id)
    ) strict`,
    "create index nook_groups_by_group on nook_groups (provider, external_id)",
  ],
};
