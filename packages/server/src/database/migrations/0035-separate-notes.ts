import type { Migration } from "#database/migrator.ts";

export const separateNotes: Migration = {
  name: "0035_separate_notes",
  statements: [
    `create table replacements (
      note_id text not null references notes (id),
      by_note_id text not null references notes (id),
      why text not null check (why in ('changed', 'wrong', 'joined')),
      primary key (note_id, by_note_id),
      check (note_id <> by_note_id)
    ) strict`,
    `insert into replacements (note_id, by_note_id, why)
      select note_id, by_note_id, why from note_replacements`,
    `drop table note_replacements`,
    `alter table replacements rename to note_replacements`,
    `create index note_replacements_by_note on note_replacements (by_note_id)`,
    `create table notes_read_alone (
      note_id text primary key references notes (id),
      read_at integer not null
    ) strict`,
  ],
};
