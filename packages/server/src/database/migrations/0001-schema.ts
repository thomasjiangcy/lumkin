import type { Migration } from "#database/migrator.ts";

export const schema: Migration = {
  name: "0001_schema",
  statements: [
    `create table threads (
      id integer primary key autoincrement,
      main integer check (main = 1),
      parent_event_id integer references events (id),
      read_up_to integer,
      handed_off integer not null default 0 check (handed_off in (0, 1)),
      created_at integer not null
    ) strict`,
    "create unique index one_main_thread on threads (main)",
    `create trigger main_thread_never_changes before update of main on threads begin
      select raise(abort, 'which thread is main never changes');
    end`,
    `create trigger main_thread_is_kept before delete on threads when old.main = 1 begin
      select raise(abort, 'the main thread is never removed');
    end`,
    "create unique index one_thread_per_message on threads (parent_event_id)",
    `create trigger thread_parent_never_changes before update of parent_event_id on threads begin
      select raise(abort, 'the message a thread is on never changes');
    end`,
    `create table people (
      id integer primary key autoincrement,
      name text,
      owner integer check (owner = 1),
      created_at integer not null
    ) strict`,
    "create unique index one_owner on people (owner)",
    `create trigger owner_never_changes before update of owner on people begin
      select raise(abort, 'who the owner is never changes');
    end`,
    `create trigger owner_is_kept before delete on people when old.owner = 1 begin
      select raise(abort, 'the owner is never removed');
    end`,
    `create table identities (
      id integer primary key autoincrement,
      person_id integer not null references people (id),
      provider text not null,
      external_id text not null,
      name text,
      created_at integer not null,
      unique (provider, external_id)
    ) strict`,
    "create index identities_by_person on identities (person_id)",
    `create table external_threads (
      id integer primary key autoincrement,
      provider text not null,
      external_id text not null,
      audience text not null check (audience in ('private', 'shared')),
      thread_id integer not null unique references threads (id),
      blocked_at integer,
      created_at integer not null,
      unique (provider, external_id)
    ) strict`,
    `create table events (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "create index events_by_thread on events (thread_id, id)",
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `create trigger events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end`,
    `create table queue (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict`,
    "create index queue_by_thread on queue (thread_id, id)",
    `create table claims (
      id integer primary key autoincrement,
      thread_id integer not null unique references threads (id),
      expires_at integer not null
    ) strict`,
    `create table idempotency_keys (
      key text primary key,
      thread_id integer not null references threads (id),
      queue_id integer not null,
      created_at integer not null
    ) strict`,
    "create index idempotency_keys_by_thread on idempotency_keys (thread_id)",
    `create table external_messages (
      id integer primary key autoincrement,
      external_thread_id integer not null references external_threads (id),
      external_id text not null,
      direction text not null check (direction in ('in', 'out')),
      queue_id integer,
      payload text,
      event_id integer references events (id),
      part integer,
      edited_at integer,
      created_at integer not null,
      unique (external_thread_id, external_id),
      unique (event_id, part),
      check (direction = 'out' or payload is not null),
      check (direction = 'in' or (event_id is not null and part is not null))
    ) strict`,
    `create table files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict`,
    `create table passkey_links (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    `create table pairing_links (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    `create table passkeys (
      credential_id text primary key,
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict`,
    `create table sessions (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    `create table secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict`,
    `create table asks (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      tool_call_id text not null,
      kind text not null,
      detail text,
      answer text check (answer in ('declined', 'stopped', 'connected')),
      result text,
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict`,
    `create table mcp_servers (
      name text primary key,
      url text not null unique,
      created_at integer not null
    ) strict`,
    `create table settings (
      key text primary key,
      value text not null,
      changed_at integer not null
    ) strict`,
    `create table automations (
      id integer primary key autoincrement,
      instructions text not null,
      trigger text not null,
      enabled_at integer,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null
    ) strict`,
    `create trigger deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end`,
    `create trigger automations_are_kept before delete on automations begin
      select raise(abort, 'automations are never removed');
    end`,
    `create table automation_runs (
      id integer primary key autoincrement,
      automation_id integer not null references automations (id),
      thread_id integer not null unique references threads (id),
      due_at integer not null,
      created_at integer not null,
      unique (automation_id, due_at)
    ) strict`,
  ],
};
