CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE threads (
      id text primary key,
      main integer check (main = 1),
      parent_event_id text references events (id),
      read_up_to integer,
      handed_off integer not null default 0 check (handed_off in (0, 1)),
      created_at integer not null
    , notified_up_to integer) strict;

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
      id text primary key,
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
      id text primary key,
      person_id text not null references people (id),
      provider text not null,
      external_id text not null,
      name text,
      created_at integer not null,
      unique (provider, external_id)
    ) strict;

CREATE INDEX identities_by_person on identities (person_id);

CREATE TABLE external_threads (
      id text primary key,
      provider text not null,
      external_id text not null,
      audience text not null check (audience in ('private', 'shared')),
      thread_id text not null unique references threads (id),
      workspace_id text,
      blocked_at integer,
      created_at integer not null, name text,
      unique (provider, external_id),
      check ((audience = 'shared') = (workspace_id is not null))
    ) strict;

CREATE TABLE events (
      seq integer primary key autoincrement,
      id text not null unique,
      thread_id text not null references threads (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX events_by_thread on events (thread_id, seq);

CREATE TRIGGER events_never_change before update on events begin
      select raise(abort, 'events never change');
    end;

CREATE TRIGGER events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end;

CREATE TABLE queue (
      seq integer primary key autoincrement,
      id text not null unique,
      thread_id text not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX queue_by_thread on queue (thread_id, seq);

CREATE TABLE claims (
      id text primary key,
      thread_id text not null unique references threads (id),
      expires_at integer not null
    ) strict;

CREATE TABLE idempotency_keys (
      key text primary key,
      thread_id text not null references threads (id),
      queue_id text not null,
      created_at integer not null
    ) strict;

CREATE INDEX idempotency_keys_by_thread on idempotency_keys (thread_id);

CREATE TABLE external_messages (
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
    ) strict;

CREATE TABLE message_text (
      event_id text primary key references events (id),
      seq integer not null unique,
      thread_id text not null references threads (id),
      author_id text references people (id),
      sent_at integer not null,
      text text not null
    ) strict;

CREATE INDEX message_text_by_thread on message_text (thread_id, sent_at);

CREATE INDEX message_text_by_author on message_text (author_id, sent_at);

CREATE TABLE tool_call (
      id text not null,
      thread_id text not null references threads (id),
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

CREATE TABLE asks (
      id text primary key,
      thread_id text not null references threads (id),
      tool_call_id text not null,
      kind text not null,
      detail text,
      answer text check (answer in ('declined', 'stopped', 'connected')),
      result text,
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict;

CREATE TABLE files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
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

CREATE TABLE machines (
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
    , setup text, setup_at integer) strict;

CREATE UNIQUE INDEX machines_by_name on machines (name) where removed_at is null;

CREATE TRIGGER removed_machines_never_change before update on machines
      when old.removed_at is not null begin
      select raise(abort, 'a removed machine never changes');
    end;

CREATE TRIGGER machines_are_kept before delete on machines begin
      select raise(abort, 'machines are never deleted');
    end;

CREATE TABLE automations (
      id text primary key,
      thread_id text not null references threads (id),
      name text,
      instructions text,
      message text,
      trigger text not null,
      enabled_at integer,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null, read_only integer not null default 0
      check (read_only in (0, 1)), made_by text not null default 'owner' check (
      made_by = 'owner' or (made_by = 'lumkin' and read_only = 1)
    ),
      check ((instructions is null) <> (message is null)),
      check ((name is null) = (instructions is null))
    ) strict;

CREATE INDEX automations_by_thread on automations (thread_id);

CREATE TRIGGER automations_never_move before update of thread_id on automations begin
      select raise(abort, 'the thread an automation belongs to never changes');
    end;

CREATE TRIGGER automations_are_kept before delete on automations begin
      select raise(abort, 'automations are never removed');
    end;

CREATE TABLE automation_runs (
      id text primary key,
      automation_id text not null references automations (id),
      thread_id text unique references threads (id),
      due_at integer not null,
      cause text not null default '',
      created_at integer not null,
      unique (automation_id, due_at, cause)
    ) strict;

CREATE TABLE automation_messages (
      seq integer primary key autoincrement,
      run_id text not null references automation_runs (id),
      tool_call_id text not null,
      text text not null,
      about text,
      event_id text unique references events (id),
      created_at integer not null, thread_id text references threads (id), held_id text references held_actions (id),
      unique (run_id, tool_call_id)
    ) strict;

CREATE TABLE automation_failures (
      run_id text primary key references automation_runs (id),
      event_id text unique references events (id),
      created_at integer not null
    , thread_id text references threads (id)) strict;

CREATE TABLE calendars (
      id text primary key,
      name text not null,
      main integer unique check (main = 1),
      provider text,
      account text,
      external_id text,
      can_edit integer not null default 1 check (can_edit in (0, 1)),
      sync_token text,
      synced_at integer,
      created_at integer not null,
      unique (provider, account, external_id),
      check ((provider is null) = (account is null) and (provider is null) = (external_id is null))
    ) strict;

CREATE TABLE calendar_access (
      thread_id text not null references threads (id),
      calendar_id text not null references calendars (id),
      level text not null check (level in ('busy', 'details', 'edit')),
      adds_here integer check (adds_here = 1),
      created_at integer not null,
      primary key (thread_id, calendar_id),
      check (adds_here is null or level = 'edit')
    ) strict;

CREATE INDEX calendar_access_by_calendar on calendar_access (calendar_id);

CREATE UNIQUE INDEX calendar_access_adds_here on calendar_access (thread_id)
      where adds_here = 1;

CREATE TABLE calendar_events (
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
      owner_response text
        check (owner_response in ('needsAction', 'declined', 'tentative', 'accepted')),
      place text not null default '',
      notes text not null default '',
      guests text not null default '[]',
      video_link text not null default '',
      added_by text references people (id),
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null, creator text, visibility text not null default 'default'
      check (visibility in ('default', 'public', 'private')),
      unique (calendar_id, external_id),
      unique (series_id, original_start),
      check ((series_id is null) = (original_start is null)),
      check ((length(starts) = 10) = (time_zone is null)),
      check ((length(ends) = 10) = (time_zone is null))
    ) strict;

CREATE INDEX calendar_events_by_calendar on calendar_events (calendar_id, ends)
      where deleted_at is null;

CREATE INDEX calendar_events_by_uid on calendar_events (uid);

CREATE INDEX calendar_events_by_person on calendar_events (added_by);

CREATE TABLE calendar_webhooks (
      id text primary key,
      calendar_id text not null references calendars (id),
      channel_id text not null unique,
      resource_id text not null,
      token_hash text not null,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX calendar_webhooks_by_calendar on calendar_webhooks (calendar_id);

CREATE TABLE setups (
      id text primary key,
      hash text not null unique,
      version text not null,
      instructions text not null,
      tools text not null,
      effort text not null,
      time_zone text not null,
      created_at integer not null
    ) strict;

CREATE TRIGGER setups_never_change before update on setups begin
      select raise(abort, 'setups never change');
    end;

CREATE TRIGGER setups_are_kept before delete on setups begin
      select raise(abort, 'setups are never deleted');
    end;

CREATE TABLE notes (
      id text primary key,
      text text not null check (length(text) between 1 and 300),
      true_from text check (true_from glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      true_until text check (true_until glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      writer text not null check (writer in ('reply', 'background')),
      created_at integer not null,
      check (true_from <= true_until)
    ) strict;

CREATE TRIGGER notes_never_change before update on notes begin
      select raise(abort, 'notes never change');
    end;

CREATE TRIGGER notes_are_kept before delete on notes begin
      select raise(abort, 'notes are never deleted');
    end;

CREATE TABLE note_messages (
      note_id text not null references notes (id),
      event_id text not null references events (id),
      primary key (note_id, event_id)
    ) strict;

CREATE INDEX note_messages_by_event on note_messages (event_id);

CREATE TABLE note_replacements (
      note_id text primary key references notes (id),
      by_note_id text not null references notes (id),
      why text not null check (why in ('changed', 'wrong', 'joined')),
      check (note_id <> by_note_id)
    ) strict;

CREATE INDEX note_replacements_by_note on note_replacements (by_note_id);

CREATE TABLE note_access (
      note_id text not null references notes (id),
      group_id text not null,
      created_at integer not null, with_changes integer not null default 0
      check (with_changes in (0, 1)),
      primary key (note_id, group_id)
    ) strict;

CREATE TABLE pinned_notes (
      note_id text primary key references notes (id),
      created_at integer not null
    ) strict;

CREATE TABLE noted_threads (
      thread_id text primary key references threads (id),
      up_to integer not null
    ) strict;

CREATE VIRTUAL TABLE note_words using fts5 (
      note_id unindexed, text, tokenize = 'porter unicode61'
    );

CREATE TABLE 'note_words_data'(id INTEGER PRIMARY KEY, block BLOB);

CREATE TABLE 'note_words_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID;

CREATE TABLE 'note_words_content'(id INTEGER PRIMARY KEY, c0, c1);

CREATE TABLE 'note_words_docsize'(id INTEGER PRIMARY KEY, sz BLOB);

CREATE TABLE 'note_words_config'(k PRIMARY KEY, v) WITHOUT ROWID;

CREATE TABLE note_vectors (
      note_id text primary key references notes (id),
      model text not null,
      vector blob not null
    ) strict;

CREATE TRIGGER automations_stay_read_only before update of read_only on automations begin
      select raise(abort, 'what an automation may use never changes');
    end;

CREATE TRIGGER automations_keep_their_maker before update of made_by on automations begin
      select raise(abort, 'who made an automation never changes');
    end;

CREATE TABLE planned_threads (
      thread_id text primary key references threads (id),
      up_to integer not null
    ) strict;

CREATE TABLE arrivals (
      id text primary key,
      source text not null check (source in ('email', 'calendar')),
      account text not null,
      external_id text not null,
      sender text not null,
      title text not null,
      text text not null,
      arrived_at integer not null,
      sorted_as text check (sorted_as in ('noise', 'soon', 'later')),
      run_id text references automation_runs (id),
      created_at integer not null,
      unique (source, account, external_id, arrived_at)
    ) strict;

CREATE INDEX arrivals_run on arrivals (run_id);

CREATE TABLE email_checks (
      account text primary key,
      started_at integer not null,
      up_to integer not null
    ) strict;

CREATE TRIGGER deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end;

CREATE TABLE checked_notes (
      note_id text primary key references notes (id),
      checked_at integer not null
    ) strict;

CREATE TABLE notes_read_together (
      note_id text primary key references notes (id),
      read_at integer not null
    ) strict;

CREATE INDEX automation_messages_by_thread on automation_messages (thread_id, event_id);

CREATE INDEX automation_failures_by_thread on automation_failures (thread_id, event_id);

CREATE TABLE nook_builds (
      seq integer primary key,
      id text not null unique,
      nook_id text not null,
      name text not null,
      thread_id text not null unique references threads (id),
      from_thread_id text not null references threads (id),
      model text not null,
      other_model text,
      base_version integer,
      offer text,
      designs integer not null,
      looked_at text,
      failed_tries integer not null default 0,
      failed_in integer,
      state text not null default 'building'
        check (state in ('building', 'asking', 'published', 'moved', 'failed')),
      told integer not null default 0,
      asked_from integer not null default 0,
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX nook_builds_unfinished on nook_builds (nook_id)
      where state in ('building', 'asking');

CREATE INDEX nook_builds_by_nook on nook_builds (nook_id, seq);

CREATE INDEX nook_builds_by_origin on nook_builds (from_thread_id);

CREATE TABLE nook_messages (
      seq integer primary key,
      thread_id text not null references threads (id),
      build_thread_id text not null references nook_builds (thread_id),
      state text not null check (state in ('asking', 'published', 'failed')),
      text text not null,
      error text,
      event_id text unique references events (id),
      created_at integer not null
    ) strict;

CREATE INDEX nook_messages_build on nook_messages (build_thread_id);

CREATE INDEX nook_messages_waiting on nook_messages (thread_id) where event_id is null;

CREATE TABLE group_settings (
      external_thread_id text not null references external_threads (id),
      key text not null,
      value text not null,
      changed_at integer not null,
      primary key (external_thread_id, key)
    ) strict;

CREATE TABLE held_actions (
      id text primary key,
      thread_id text not null references threads (id),
      tool_call_id text not null,
      action text not null,
      state text not null,
      goes_at integer,
      question text,
      answer text,
      problem text,
      link text,
      replaced_by text references held_actions (id),
      told integer not null default 0,
      created_at integer not null,
      changed_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict;

CREATE INDEX held_actions_replaced on held_actions (replaced_by);

CREATE INDEX held_actions_open on held_actions (state) where state in ('going', 'sending');

CREATE TABLE offers (
      id text primary key,
      thread_id text not null references threads (id),
      offer text not null,
      about text not null,
      created_at integer not null
    , held_id text references automations (id)) strict;

CREATE INDEX offers_by_thread on offers (thread_id);

CREATE INDEX offers_by_held on offers (held_id) where held_id is not null;

CREATE INDEX automation_messages_by_held on automation_messages (held_id)
      where held_id is not null;

CREATE INDEX held_actions_untold on held_actions (thread_id)
      where told = 0 and state in ('done', 'dropped', 'failed', 'unsure', 'outdated');

CREATE TABLE event_access (
      event_id text not null references calendar_events (id),
      thread_id text not null references threads (id),
      created_at integer not null,
      primary key (event_id, thread_id)
    ) strict;

CREATE INDEX event_access_by_thread on event_access (thread_id);

CREATE TABLE own_messages (
      seq integer primary key autoincrement,
      thread_id text not null references threads (id),
      text text not null,
      event_id text unique references events (id),
      created_at integer not null
    ) strict;

CREATE INDEX own_messages_waiting on own_messages (thread_id) where event_id is null;
