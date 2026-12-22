CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE threads (
      id integer primary key autoincrement,
      main integer check (main = 1),
      parent_event_id integer references events (id),
      read_up_to integer,
      handed_off integer not null default 0 check (handed_off in (0, 1)),
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX one_main_thread on threads (main);

CREATE TRIGGER main_thread_never_changes before update of main on threads begin
      select raise(abort, 'which thread is main never changes');
    end;

CREATE TRIGGER main_thread_is_kept before delete on threads when old.main = 1 begin
      select raise(abort, 'the main thread is never removed');
    end;

CREATE UNIQUE INDEX one_thread_per_message on threads (parent_event_id);

CREATE TRIGGER thread_parent_never_changes before update of parent_event_id on threads begin
      select raise(abort, 'the message a thread is on never changes');
    end;

CREATE TABLE people (
      id integer primary key autoincrement,
      name text,
      owner integer check (owner = 1),
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX one_owner on people (owner);

CREATE TRIGGER owner_never_changes before update of owner on people begin
      select raise(abort, 'who the owner is never changes');
    end;

CREATE TRIGGER owner_is_kept before delete on people when old.owner = 1 begin
      select raise(abort, 'the owner is never removed');
    end;

CREATE TABLE identities (
      id integer primary key autoincrement,
      person_id integer not null references people (id),
      provider text not null,
      external_id text not null,
      name text,
      created_at integer not null,
      unique (provider, external_id)
    ) strict;

CREATE INDEX identities_by_person on identities (person_id);

CREATE TABLE external_threads (
      id integer primary key autoincrement,
      provider text not null,
      external_id text not null,
      audience text not null check (audience in ('private', 'shared')),
      thread_id integer not null unique references threads (id),
      blocked_at integer,
      created_at integer not null,
      unique (provider, external_id)
    ) strict;

CREATE TABLE events (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX events_by_thread on events (thread_id, id);

CREATE TRIGGER events_never_change before update on events begin
      select raise(abort, 'events never change');
    end;

CREATE TRIGGER events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end;

CREATE TABLE queue (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX queue_by_thread on queue (thread_id, id);

CREATE TABLE claims (
      id integer primary key autoincrement,
      thread_id integer not null unique references threads (id),
      expires_at integer not null
    ) strict;

CREATE TABLE idempotency_keys (
      key text primary key,
      thread_id integer not null references threads (id),
      queue_id integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX idempotency_keys_by_thread on idempotency_keys (thread_id);

CREATE TABLE external_messages (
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
    ) strict;

CREATE TABLE files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE passkey_links (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE pairing_links (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE passkeys (
      credential_id text primary key,
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict;

CREATE TABLE sessions (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict;

CREATE TABLE asks (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      tool_call_id text not null,
      kind text not null,
      detail text,
      answer text check (answer in ('declined', 'stopped', 'connected')),
      result text,
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict;

CREATE TABLE mcp_servers (
      name text primary key,
      url text not null unique,
      created_at integer not null
    ) strict;

CREATE TABLE settings (
      key text primary key,
      value text not null,
      changed_at integer not null
    ) strict;

CREATE TABLE automation_runs (
      id integer primary key autoincrement,
      automation_id integer not null references automations (id),
      thread_id integer not null unique references threads (id),
      due_at integer not null,
      created_at integer not null,
      unique (automation_id, due_at)
    ) strict;

CREATE TABLE message_text (
      event_id integer primary key references events (id),
      thread_id integer not null references threads (id),
      author_id integer references people (id),
      sent_at integer not null,
      text text not null
    ) strict;

CREATE INDEX message_text_by_thread on message_text (thread_id, sent_at);

CREATE INDEX message_text_by_author on message_text (author_id, sent_at);

CREATE TABLE tool_call (
      id text not null,
      thread_id integer not null references threads (id),
      name text not null,
      input text not null,
      started_at integer not null,
      result text,
      failed integer check (failed in (0, 1)),
      finished_at integer,
      primary key (thread_id, id)
    ) strict;

CREATE INDEX tool_call_by_thread on tool_call (thread_id, started_at);

CREATE INDEX tool_call_by_name on tool_call (name, started_at);

CREATE TABLE machines (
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
    ) strict;

CREATE UNIQUE INDEX machines_by_name on machines (name) where removed_at is null;

CREATE TRIGGER removed_machines_never_change before update on machines
      when old.removed_at is not null begin
      select raise(abort, 'a removed machine never changes');
    end;

CREATE TRIGGER machines_are_kept before delete on machines begin
      select raise(abort, 'machines are never deleted');
    end;

CREATE TABLE "automations" (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      name text not null,
      instructions text not null,
      trigger text not null,
      enabled_at integer,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null
    ) strict;

CREATE INDEX automations_by_thread on automations (thread_id);

CREATE TRIGGER deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end;

CREATE TRIGGER automations_never_move before update of thread_id on automations begin
      select raise(abort, 'the thread an automation belongs to never changes');
    end;

CREATE TRIGGER automations_are_kept before delete on automations begin
      select raise(abort, 'automations are never removed');
    end;

CREATE TABLE automation_messages (
      id integer primary key autoincrement,
      run_id integer not null references automation_runs (id),
      tool_call_id text not null,
      text text not null,
      event_id integer unique references events (id),
      created_at integer not null,
      unique (run_id, tool_call_id)
    ) strict;

CREATE INDEX automation_messages_waiting on automation_messages (run_id)
      where event_id is null;

CREATE TABLE automation_failures (
      run_id integer primary key references automation_runs (id),
      event_id integer unique references events (id),
      created_at integer not null
    ) strict;

CREATE INDEX automation_failures_waiting on automation_failures (run_id)
      where event_id is null;

CREATE TABLE calendar_events (
      id integer primary key autoincrement,
      title text not null,
      starts text not null,
      ends text not null,
      time_zone text,
      place text not null,
      notes text not null,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null,
      check (length(starts) = case when time_zone is null then 10 else 16 end),
      check (length(ends) = length(starts))
    ) strict;

CREATE INDEX calendar_events_by_end on calendar_events (ends) where deleted_at is null;
