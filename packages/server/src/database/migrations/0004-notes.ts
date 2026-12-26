import type { Migration } from "#database/migrator.ts";

const date = "glob '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";

export const notes: Migration = {
  name: "0004_notes",
  statements: [
    `create table notes (
      id text primary key,
      text text not null check (length(text) between 1 and 300),
      true_from text check (true_from ${date}),
      true_until text check (true_until ${date}),
      writer text not null check (writer in ('reply', 'background')),
      created_at integer not null,
      check (true_from <= true_until)
    ) strict`,
    `create trigger notes_never_change before update on notes begin
      select raise(abort, 'notes never change');
    end`,
    `create trigger notes_are_kept before delete on notes begin
      select raise(abort, 'notes are never deleted');
    end`,
    `create table note_messages (
      note_id text not null references notes (id),
      event_id text not null references events (id),
      primary key (note_id, event_id)
    ) strict`,
    "create index note_messages_by_event on note_messages (event_id)",
    `create table note_replacements (
      note_id text primary key references notes (id),
      by_note_id text not null references notes (id),
      why text not null check (why in ('changed', 'wrong', 'joined')),
      check (note_id <> by_note_id)
    ) strict`,
    "create index note_replacements_by_note on note_replacements (by_note_id)",
    `create table note_access (
      note_id text not null references notes (id),
      group_id text not null,
      created_at integer not null,
      primary key (note_id, group_id)
    ) strict`,
    `create table pinned_notes (
      note_id text primary key references notes (id),
      created_at integer not null
    ) strict`,
    `create table noted_threads (
      thread_id text primary key references threads (id),
      up_to integer not null
    ) strict`,
    `create virtual table note_words using fts5 (
      note_id unindexed, text, tokenize = 'porter unicode61'
    )`,
    `create table note_vectors (
      note_id text primary key references notes (id),
      model text not null,
      vector blob not null
    ) strict`,
  ],
};
