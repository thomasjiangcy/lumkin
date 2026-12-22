import type { Migration } from "#database/migrator.ts";

export const members: Migration = {
  name: "0001_members",
  statements: [
    `create table members (
      id text primary key,
      name text,
      operator integer check (operator = 1),
      created_at integer not null
    ) strict`,
    "create unique index one_operator on members (operator)",
    `create table passkey_links (
      token_hash text primary key,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index passkey_links_by_member on passkey_links (member_id)",
    `create table invites (
      id text primary key,
      ask_id text not null unique,
      token_hash text not null unique,
      name text not null,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    `create table passkeys (
      credential_id text primary key,
      member_id text not null references members (id),
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict`,
    "create index passkeys_by_member on passkeys (member_id)",
    `create table pairing_links (
      token_hash text primary key,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index pairing_links_by_member on pairing_links (member_id)",
    `create table telegram_accounts (
      account text primary key,
      member_id text not null references members (id),
      created_at integer not null
    ) strict`,
    "create index telegram_accounts_by_member on telegram_accounts (member_id)",
    `create table telegram_groups (
      chat text primary key,
      member_id text not null references members (id),
      created_at integer not null
    ) strict`,
    "create index telegram_groups_by_member on telegram_groups (member_id)",
    `create table secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict`,
    `create table sessions (
      token_hash text primary key,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index sessions_by_member on sessions (member_id)",
  ],
};
