import type { Migration } from "#database/migrator.ts";

export const automationsAndCalendar: Migration = {
  name: "0005_automations_and_calendar",
  statements: [
    `create table new_automations (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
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
    `insert into new_automations
      select id, (select id from threads where main = 1), substr(instructions, 1, 40),
        instructions, null, trigger,
        enabled_at, deleted_at, created_at, changed_at
      from automations`,
    "drop table automations",
    "alter table new_automations rename to automations",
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
    `create table new_automation_runs (
      id integer primary key autoincrement,
      automation_id integer not null references automations (id),
      thread_id integer unique references threads (id),
      due_at integer not null,
      cause text not null default '',
      created_at integer not null,
      unique (automation_id, due_at, cause)
    ) strict`,
    `insert into new_automation_runs (id, automation_id, thread_id, due_at, created_at)
      select id, automation_id, thread_id, due_at, created_at from automation_runs`,
    "drop table automation_runs",
    "alter table new_automation_runs rename to automation_runs",
    `create table automation_messages (
      id integer primary key autoincrement,
      run_id integer not null references automation_runs (id),
      tool_call_id text not null,
      text text not null,
      about text,
      event_id integer unique references events (id),
      created_at integer not null,
      unique (run_id, tool_call_id)
    ) strict`,
    `create index automation_messages_waiting on automation_messages (run_id)
      where event_id is null`,
    `create table automation_failures (
      run_id integer primary key references automation_runs (id),
      event_id integer unique references events (id),
      created_at integer not null
    ) strict`,
    `create index automation_failures_waiting on automation_failures (run_id)
      where event_id is null`,
    `create table calendars (
      id integer primary key autoincrement,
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
    `insert into calendars (name, main, created_at)
      select 'Personal', 1, created_at from threads where main = 1`,
    `create table calendar_access (
      thread_id integer not null references threads (id),
      calendar_id integer not null references calendars (id),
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
      id integer primary key autoincrement,
      calendar_id integer not null references calendars (id),
      uid text not null,
      external_id text,
      etag text,
      series_id integer references calendar_events (id),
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
      added_by integer references people (id),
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
      id integer primary key autoincrement,
      calendar_id integer not null references calendars (id),
      channel_id text not null unique,
      resource_id text not null,
      token_hash text not null,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    "create index calendar_webhooks_by_calendar on calendar_webhooks (calendar_id)",
  ],
};
