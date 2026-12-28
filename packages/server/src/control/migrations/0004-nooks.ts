import type { Migration } from "#database/migrator.ts";

export const nooks: Migration = {
  name: "0004_nooks",
  statements: [
    `create table nooks (
      id text primary key,
      owner_id text not null references members (id),
      name text not null collate nocase,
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
  ],
};
