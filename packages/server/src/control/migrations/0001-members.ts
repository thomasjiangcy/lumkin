import type { Migration } from "#database/migrator.ts";

export const members: Migration = {
  name: "0001_members",
  statements: [
    `create table members (
      id integer primary key autoincrement,
      owner integer check (owner = 1),
      created_at integer not null
    ) strict`,
    "create unique index one_owner on members (owner)",
    `create table passkey_links (
      token_hash text primary key,
      member_id integer not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index passkey_links_by_member on passkey_links (member_id)",
    `create table passkeys (
      credential_id text primary key,
      member_id integer not null references members (id),
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict`,
    "create index passkeys_by_member on passkeys (member_id)",
    `create table sessions (
      token_hash text primary key,
      member_id integer not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index sessions_by_member on sessions (member_id)",
  ],
};
