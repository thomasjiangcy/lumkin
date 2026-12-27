import type { Migration } from "#database/migrator.ts";

export const checkedNotes: Migration = {
  name: "0010_checked_notes",
  statements: [
    `create table checked_notes (
      note_id text primary key references notes (id),
      checked_at integer not null
    ) strict`,
  ],
};
