import type { Migration } from "#database/migrator.ts";

export const notesReadTogether: Migration = {
  name: "0012_notes_read_together",
  statements: [
    `create table notes_read_together (
      note_id text primary key references notes (id),
      read_at integer not null
    ) strict`,
  ],
};
