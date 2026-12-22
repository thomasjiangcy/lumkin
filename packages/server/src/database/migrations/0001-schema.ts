import type { Migration } from "#database/migrator.ts";

export const schema: Migration = {
  name: "0001_schema",
  statements: [
    `create table threads (
      id text primary key,
      main integer check (main = 1),
      parent_event_id text references events (id),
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
      id text primary key,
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
      id text primary key,
      person_id text not null references people (id),
      provider text not null,
      external_id text not null,
      name text,
      created_at integer not null,
      unique (provider, external_id)
    ) strict`,
    "create index identities_by_person on identities (person_id)",
    `create table external_threads (
      id text primary key,
      provider text not null,
      external_id text not null,
      audience text not null check (audience in ('private', 'shared')),
      thread_id text not null unique references threads (id),
      blocked_at integer,
      created_at integer not null,
      unique (provider, external_id)
    ) strict`,
    `create table events (
      seq integer primary key autoincrement,
      id text not null unique,
      thread_id text not null references threads (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "create index events_by_thread on events (thread_id, seq)",
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `create trigger events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end`,
    `create table queue (
      seq integer primary key autoincrement,
      id text not null unique,
      thread_id text not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict`,
    "create index queue_by_thread on queue (thread_id, seq)",
    `create table claims (
      id text primary key,
      thread_id text not null unique references threads (id),
      expires_at integer not null
    ) strict`,
    `create table idempotency_keys (
      key text primary key,
      thread_id text not null references threads (id),
      queue_id text not null,
      created_at integer not null
    ) strict`,
    "create index idempotency_keys_by_thread on idempotency_keys (thread_id)",
    `create table external_messages (
      seq integer primary key autoincrement,
      external_thread_id text not null references external_threads (id),
      external_id text not null,
      direction text not null check (direction in ('in', 'out')),
      queue_id text,
      payload text,
      event_id text references events (id),
      part integer,
      edited_at integer,
      created_at integer not null,
      unique (external_thread_id, external_id),
      unique (event_id, part),
      check (direction = 'out' or payload is not null),
      check (direction = 'in' or (event_id is not null and part is not null))
    ) strict`,
    `create table message_text (
      event_id text primary key references events (id),
      seq integer not null unique,
      thread_id text not null references threads (id),
      author_id text references people (id),
      sent_at integer not null,
      text text not null
    ) strict`,
    "create index message_text_by_thread on message_text (thread_id, sent_at)",
    "create index message_text_by_author on message_text (author_id, sent_at)",
    `create table tool_call (
      id text not null,
      thread_id text not null references threads (id),
      name text not null,
      input text not null,
      started_at integer not null,
      result text,
      failed integer check (failed in (0, 1)),
      finished_at integer,
      primary key (thread_id, id)
    ) strict`,
    "create index tool_call_by_thread on tool_call (thread_id, started_at)",
    "create index tool_call_by_name on tool_call (name, started_at)",
    `create table asks (
      id text primary key,
      thread_id text not null references threads (id),
      tool_call_id text not null,
      kind text not null,
      detail text,
      answer text check (answer in ('declined', 'stopped', 'connected')),
      result text,
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict`,
    `create table files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict`,
    `create table pairing_links (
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
    `create table machines (
      id text primary key,
      name text not null,
      public_key blob not null unique check (length(public_key) = 32),
      os text not null check (os in ('macos', 'linux', 'windows')),
      os_version text not null,
      arch text not null check (arch in ('arm64', 'x64')),
      version text not null,
      last_seen_at integer not null,
      removed_at integer,
      created_at integer not null
    ) strict`,
    "create unique index machines_by_name on machines (name) where removed_at is null",
    `create trigger removed_machines_never_change before update on machines
      when old.removed_at is not null begin
      select raise(abort, 'a removed machine never changes');
    end`,
    `create trigger machines_are_kept before delete on machines begin
      select raise(abort, 'machines are never deleted');
    end`,
    `create table automations (
      id text primary key,
      thread_id text not null references threads (id),
      name text,
      instructions text,
      message text,
      trigger text not null,
      enabled_at integer,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null,
      check ((instructions is null) <> (message is null)),
      check ((name is null) = (instructions is null))
    ) strict`,
    "create index automations_by_thread on automations (thread_id)",
    `create trigger deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end`,
    `create trigger automations_never_move before update of thread_id on automations begin
      select raise(abort, 'the thread an automation belongs to never changes');
    end`,
    `create trigger automations_are_kept before delete on automations begin
      select raise(abort, 'automations are never removed');
    end`,
    `create table automation_runs (
      id text primary key,
      automation_id text not null references automations (id),
      thread_id text unique references threads (id),
      due_at integer not null,
      cause text not null default '',
      created_at integer not null,
      unique (automation_id, due_at, cause)
    ) strict`,
    `create table automation_messages (
      seq integer primary key autoincrement,
      run_id text not null references automation_runs (id),
      tool_call_id text not null,
      text text not null,
      about text,
      event_id text unique references events (id),
      created_at integer not null,
      unique (run_id, tool_call_id)
    ) strict`,
    `create index automation_messages_waiting on automation_messages (run_id)
      where event_id is null`,
    `create table automation_failures (
      run_id text primary key references automation_runs (id),
      event_id text unique references events (id),
      created_at integer not null
    ) strict`,
    `create index automation_failures_waiting on automation_failures (run_id)
      where event_id is null`,
    `create table calendars (
      id text primary key,
      name text not null,
      main integer unique check (main = 1),
      provider text,
      account text,
      external_id text,
      can_edit integer not null default 1 check (can_edit in (0, 1)),
      hidden integer not null default 0 check (hidden in (0, 1)),
      sync_token text,
      synced_at integer,
      created_at integer not null,
      unique (provider, account, external_id),
      check ((provider is null) = (account is null) and (provider is null) = (external_id is null))
    ) strict`,
    `create table calendar_access (
      thread_id text not null references threads (id),
      calendar_id text not null references calendars (id),
      level text not null check (level in ('busy', 'details', 'edit')),
      adds_here integer check (adds_here = 1),
      created_at integer not null,
      primary key (thread_id, calendar_id),
      check (adds_here is null or level = 'edit')
    ) strict`,
    "create index calendar_access_by_calendar on calendar_access (calendar_id)",
    `create unique index calendar_access_adds_here on calendar_access (thread_id)
      where adds_here = 1`,
    `create table calendar_events (
      id text primary key,
      calendar_id text not null references calendars (id),
      uid text not null,
      external_id text,
      etag text,
      series_id text references calendar_events (id),
      original_start text,
      title text not null,
      starts text not null,
      ends text not null,
      time_zone text,
      recurrence text not null default '[]',
      status text not null default 'confirmed'
        check (status in ('confirmed', 'tentative', 'cancelled')),
      busy integer not null default 1 check (busy in (0, 1)),
      private integer not null default 0 check (private in (0, 1)),
      owner_response text
        check (owner_response in ('needsAction', 'declined', 'tentative', 'accepted')),
      place text not null default '',
      notes text not null default '',
      details text,
      added_by text references people (id),
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null,
      unique (calendar_id, external_id),
      unique (series_id, original_start),
      check ((series_id is null) = (original_start is null)),
      check ((length(starts) = 10) = (time_zone is null)),
      check ((length(ends) = 10) = (time_zone is null))
    ) strict`,
    `create index calendar_events_by_calendar on calendar_events (calendar_id, ends)
      where deleted_at is null`,
    "create index calendar_events_by_uid on calendar_events (uid)",
    "create index calendar_events_by_person on calendar_events (added_by)",
    `create table calendar_webhooks (
      id text primary key,
      calendar_id text not null references calendars (id),
      channel_id text not null unique,
      resource_id text not null,
      token_hash text not null,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index calendar_webhooks_by_calendar on calendar_webhooks (calendar_id)",
  ],
};
