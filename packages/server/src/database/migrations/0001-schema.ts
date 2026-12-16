import type { Migration } from "#database/migrator.ts";

export const schema: Migration = {
  name: "0001_schema",
  statements: [
    // Only what is fixed when a thread starts, and what the owner has read. What happens in it is
    // in its events.
    //
    // `main` is 1 on the main thread and nothing on any other. Being main is a mark on one thread,
    // not a kind of thread, so the others say nothing about what they are.
    //
    // `parent_event_id` is the message in main a thread hangs off, as a Slack thread does. Nothing
    // on main. `read_up_to` is the last event the owner has seen in it. `handed_off` is whether
    // Lumkin handed its message to it to answer: it reads main up to the message alone, and runs
    // without the owner writing in it.
    `create table threads (
      id integer primary key autoincrement,
      main integer check (main = 1),
      parent_event_id integer references events (id),
      read_up_to integer,
      handed_off integer not null default 0 check (handed_off in (0, 1)),
      created_at integer not null
    ) strict`,
    // Only one row can have it. Rows without it don't count against each other.
    "create unique index one_main_thread on threads (main)",
    `create trigger main_thread_never_changes before update of main on threads begin
      select raise(abort, 'which thread is main never changes');
    end`,
    `create trigger main_thread_is_kept before delete on threads when old.main = 1 begin
      select raise(abort, 'the main thread is never removed');
    end`,
    // A message has one thread at most. Threads without one don't count against each other.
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
    // Without autoincrement, the id of a taken input could be used again.
    `create table queue (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict`,
    "create index queue_by_thread on queue (thread_id, id)",
    // Every claim gets a new id, so a worker can tell that its own is gone.
    `create table claims (
      id integer primary key autoincrement,
      thread_id integer not null unique references threads (id),
      expires_at integer not null
    ) strict`,
    // Kept after the message leaves the queue, so that a retry is still recognised.
    `create table idempotency_keys (
      key text primary key,
      thread_id integer not null references threads (id),
      queue_id integer not null,
      created_at integer not null
    ) strict`,
    "create index idempotency_keys_by_thread on idempotency_keys (thread_id)",
    // What each file is, by the hash its contents are kept under, however it arrived.
    `create table files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict`,
    // One-time links that let whoever opens them register a passkey. Only the SHA-256 of each
    // link's token is kept, so a copy of the database lets no one in.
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
    // The owner's passkeys. Only public keys, so nothing here lets anyone in.
    `create table passkeys (
      credential_id text primary key,
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict`,
    // Signed-in browsers. Only the SHA-256 of each session's token is kept, as for setup links.
    `create table sessions (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    // Each value encrypted with AES-256-GCM, under a key kept outside the database.
    `create table secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict`,
    // A tool call that waits on the owner, to connect something or say yes to it. It stays started,
    // and its turn waits, until the owner connects it or answers: "declined" to go on without,
    // "stopped" to end the turn, "connected" with the account if there is one.
    `create table asks (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      tool_call_id text not null,
      capability text not null,
      answer text check (answer in ('declined', 'stopped', 'connected')),
      account text,
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict`,
    // A remote MCP server the owner connected. Its tools are offered to every thread.
    `create table mcp_servers (
      name text primary key,
      url text not null unique,
      created_at integer not null
    ) strict`,
    // One of the owner's settings, as JSON. A setting with no row is at its default.
    `create table settings (
      key text primary key,
      value text not null,
      changed_at integer not null
    ) strict`,
  ],
};
