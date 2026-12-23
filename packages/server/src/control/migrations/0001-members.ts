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
      provider text not null,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index pairing_links_by_member on pairing_links (member_id)",
    `create table linked_accounts (
      provider text not null,
      external_id text not null,
      member_id text not null references members (id),
      created_at integer not null,
      primary key (provider, external_id)
    ) strict`,
    "create index linked_accounts_by_member on linked_accounts (member_id)",
    `create table linked_groups (
      provider text not null,
      external_id text not null,
      member_id text not null references members (id),
      created_at integer not null,
      primary key (provider, external_id)
    ) strict`,
    "create index linked_groups_by_member on linked_groups (member_id)",
    `create table connected_accounts (
      provider text not null,
      external_id text not null,
      member_id text not null references members (id),
      created_at integer not null,
      primary key (provider, external_id, member_id)
    ) strict`,
    "create index connected_accounts_by_member on connected_accounts (member_id)",
    `create table shared_files (
      token_hash text primary key,
      member_id text not null references members (id),
      hash text not null,
      name text,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index shared_files_by_member on shared_files (member_id)",
    `create table machine_keys (
      public_key blob primary key check (length(public_key) = 32),
      member_id text not null references members (id),
      created_at integer not null
    ) strict`,
    "create index machine_keys_by_member on machine_keys (member_id)",
    `create table secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict`,
    `create table settings (
      key text primary key,
      value text not null,
      changed_at integer not null
    ) strict`,
    `create table sessions (
      seq integer primary key autoincrement,
      id text not null unique,
      token_hash text not null unique,
      member_id text not null references members (id),
      device text not null,
      last_used_at integer not null,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index sessions_by_member on sessions (member_id)",
    `create table new_sign_ins (
      session_id text primary key,
      member_id text not null references members (id),
      device text not null,
      answer text check (answer in ('confirmed', 'ended')),
      telegram_chat_id text,
      telegram_message_id text,
      closed_at integer,
      created_at integer not null,
      check ((telegram_chat_id is null) = (telegram_message_id is null))
    ) strict`,
    "create index new_sign_ins_by_member on new_sign_ins (member_id)",
  ],
};
