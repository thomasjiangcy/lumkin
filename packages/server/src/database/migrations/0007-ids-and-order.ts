import type { Migration } from "#database/migrator.ts";
import { uuidInSql } from "#database/uuid.ts";

const newId = (kind: string, old: string) =>
  `(select id from new_ids where kind = '${kind}' and old = ${old})`;

const numbered = {
  thread: "select id as old from old_threads",
  person: "select id as old from old_people",
  identity: "select id as old from old_identities",
  external_thread: "select id as old from old_external_threads",
  event: "select id as old from old_events",
  queue: `select id as old from old_queue
    union select queue_id from old_idempotency_keys
    union select queue_id from old_external_messages where queue_id is not null
    union select json_extract(data, '$.queueId') from old_events where type = 'input'`,
  claim: "select id as old from old_claims",
  ask: "select id as old from old_asks",
  machine: "select id as old from old_machines",
  automation: "select id as old from old_automations",
  automation_run: "select id as old from old_automation_runs",
  calendar: "select id as old from old_calendars",
  calendar_event: "select id as old from old_calendar_events",
  calendar_webhook: "select id as old from old_calendar_webhooks",
};

const field = (name: string) => `json_extract(data, '$.${name}')`;

const input = `json_patch(data, json_object(
  'queueId', ${newId("queue", field("queueId"))},
  'authorId', ${newId("person", field("authorId"))},
  'automationId', ${newId("automation", field("automationId"))}
))`;

const fromAutomation = `json_patch(data, json_object(
  'automationId', ${newId("automation", field("automationId"))},
  'runThreadId', ${newId("thread", field("runThreadId"))}
))`;

const rows = {
  threads: `${newId("thread", "was.id")}, main, ${newId("event", "parent_event_id")}, read_up_to,
    handed_off, created_at`,
  people: `${newId("person", "was.id")}, name, owner, created_at`,
  identities: `${newId("identity", "was.id")}, ${newId("person", "person_id")}, provider, external_id,
    name, created_at`,
  external_threads: `${newId("external_thread", "was.id")}, provider, external_id, audience,
    ${newId("thread", "thread_id")}, blocked_at, created_at`,
  events: `id, ${newId("event", "was.id")}, ${newId("thread", "thread_id")}, type,
    case
      when type = 'input' then ${input}
      when type in ('sent', 'run-failed') then ${fromAutomation}
      else data
    end, created_at`,
  queue: `id, ${newId("queue", "was.id")}, ${newId("thread", "thread_id")}, ${input}, created_at`,
  claims: `${newId("claim", "was.id")}, ${newId("thread", "thread_id")}, expires_at`,
  idempotency_keys: `key, ${newId("thread", "thread_id")}, ${newId("queue", "queue_id")},
    created_at`,
  external_messages: `id, ${newId("external_thread", "external_thread_id")}, external_id,
    direction, ${newId("queue", "queue_id")}, payload, ${newId("event", "event_id")}, part,
    edited_at, created_at`,
  asks: `${newId("ask", "was.id")}, ${newId("thread", "thread_id")}, tool_call_id, kind,
    case when json_extract(detail, '$.from.kind') = 'machine'
      then json_set(detail, '$.from.id',
        ${newId("machine", "json_extract(detail, '$.from.id')")})
      else detail
    end, answer, result, created_at`,
  message_text: `${newId("event", "event_id")}, event_id, ${newId("thread", "thread_id")},
    ${newId("person", "author_id")}, sent_at, text`,
  tool_call: `id, ${newId("thread", "thread_id")}, name, input, started_at, result, failed,
    finished_at`,
  machines: `${newId("machine", "was.id")}, name, public_key, os, os_version, arch, version,
    last_seen_at, removed_at, created_at`,
  automations: `${newId("automation", "was.id")}, ${newId("thread", "thread_id")}, name,
    instructions, message,
    case when json_type(trigger, '$.events') = 'array'
      then json_set(trigger, '$.events', json((
        select json_group_array(new_ids.id) from json_each(trigger, '$.events') as event
        join new_ids on new_ids.kind = 'calendar_event' and new_ids.old = event.value
      )))
      else trigger
    end, enabled_at, deleted_at, created_at, changed_at`,
  automation_runs: `${newId("automation_run", "was.id")}, ${newId("automation", "automation_id")},
    ${newId("thread", "thread_id")}, due_at,
    case when cause = '' then cause
      else 'event:' || ${newId("calendar_event", "cast(substr(cause, 7) as integer)")}
        || substr(cause, 6 + instr(substr(cause, 7), ':'))
    end, created_at`,
  automation_messages: `id, ${newId("automation_run", "run_id")}, tool_call_id, text, about,
    ${newId("event", "event_id")}, created_at`,
  automation_failures: `${newId("automation_run", "run_id")}, ${newId("event", "event_id")},
    created_at`,
  calendars: `${newId("calendar", "was.id")}, name, main, provider, account, external_id, can_edit,
    hidden, sync_token, synced_at, created_at`,
  calendar_access: `${newId("thread", "thread_id")}, ${newId("calendar", "calendar_id")}, level,
    adds_here, created_at`,
  calendar_events: `${newId("calendar_event", "was.id")}, ${newId("calendar", "calendar_id")}, uid,
    external_id, etag, ${newId("calendar_event", "series_id")}, original_start, title, starts,
    ends, time_zone, recurrence, status, busy, private, owner_response, place, notes, details,
    ${newId("person", "added_by")}, deleted_at, created_at, changed_at`,
  calendar_webhooks: `${newId("calendar_webhook", "was.id")}, ${newId("calendar", "calendar_id")},
    channel_id, resource_id, token_hash, expires_at, created_at`,
};

const tables = Object.keys(rows);

export const idsAndOrder: Migration = {
  name: "0007_ids_and_order",
  statements: [
    ...tables.map((table) => `alter table ${table} rename to old_${table}`),
    `create table new_ids (
      kind text not null,
      old integer not null,
      id text not null,
      primary key (kind, old)
    ) strict, without rowid`,
    ...Object.entries(numbered).map(
      ([kind, old]) => `insert into new_ids select '${kind}', old, ${uuidInSql} from (${old})`,
    ),
    `create table threads (
      id text primary key,
      main integer check (main = 1),
      parent_event_id text references events (id),
      read_up_to integer,
      handed_off integer not null default 0 check (handed_off in (0, 1)),
      created_at integer not null
    ) strict`,
    `create table people (
      id text primary key,
      name text,
      owner integer check (owner = 1),
      created_at integer not null
    ) strict`,
    `create table identities (
      id text primary key,
      person_id text not null references people (id),
      provider text not null,
      external_id text not null,
      name text,
      created_at integer not null,
      unique (provider, external_id)
    ) strict`,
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
    `create table queue (
      seq integer primary key autoincrement,
      id text not null unique,
      thread_id text not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict`,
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
    `create table message_text (
      event_id text primary key references events (id),
      seq integer not null unique,
      thread_id text not null references threads (id),
      author_id text references people (id),
      sent_at integer not null,
      text text not null
    ) strict`,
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
    `create table automation_failures (
      run_id text primary key references automation_runs (id),
      event_id text unique references events (id),
      created_at integer not null
    ) strict`,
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
    `create table calendar_webhooks (
      id text primary key,
      calendar_id text not null references calendars (id),
      channel_id text not null unique,
      resource_id text not null,
      token_hash text not null,
      expires_at integer not null,
      created_at integer not null
    ) strict`,
    ...Object.entries(rows).map(
      ([table, columns]) => `insert into ${table} select ${columns} from old_${table} as was`,
    ),
    ...tables.map((table) => `drop table old_${table}`),
    "drop table new_ids",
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
    "create unique index one_owner on people (owner)",
    `create trigger owner_never_changes before update of owner on people begin
      select raise(abort, 'who the owner is never changes');
    end`,
    `create trigger owner_is_kept before delete on people when old.owner = 1 begin
      select raise(abort, 'the owner is never removed');
    end`,
    "create index identities_by_person on identities (person_id)",
    "create index events_by_thread on events (thread_id, seq)",
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `create trigger events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end`,
    "create index queue_by_thread on queue (thread_id, seq)",
    "create index idempotency_keys_by_thread on idempotency_keys (thread_id)",
    "create index message_text_by_thread on message_text (thread_id, sent_at)",
    "create index message_text_by_author on message_text (author_id, sent_at)",
    "create index tool_call_by_thread on tool_call (thread_id, started_at)",
    "create index tool_call_by_name on tool_call (name, started_at)",
    "create unique index machines_by_name on machines (name) where removed_at is null",
    `create trigger removed_machines_never_change before update on machines
      when old.removed_at is not null begin
      select raise(abort, 'a removed machine never changes');
    end`,
    `create trigger machines_are_kept before delete on machines begin
      select raise(abort, 'machines are never deleted');
    end`,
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
    `create index automation_messages_waiting on automation_messages (run_id)
      where event_id is null`,
    `create index automation_failures_waiting on automation_failures (run_id)
      where event_id is null`,
    "create index calendar_access_by_calendar on calendar_access (calendar_id)",
    `create unique index calendar_access_adds_here on calendar_access (thread_id)
      where adds_here = 1`,
    `create index calendar_events_by_calendar on calendar_events (calendar_id, ends)
      where deleted_at is null`,
    "create index calendar_events_by_uid on calendar_events (uid)",
    "create index calendar_events_by_person on calendar_events (added_by)",
    "create index calendar_webhooks_by_calendar on calendar_webhooks (calendar_id)",
  ],
};
