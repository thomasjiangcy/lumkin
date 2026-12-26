import type { Migration } from "#database/migrator.ts";

const cleared = "(select id from notes where writer = 'background')";

export const clearBackgroundNotes: Migration = {
  name: "0005_clear_background_notes",
  statements: [
    "drop trigger notes_are_kept",
    `delete from note_replacements where note_id in ${cleared} or by_note_id in ${cleared}`,
    `delete from note_messages where note_id in ${cleared}`,
    `delete from note_access where note_id in ${cleared}`,
    `delete from pinned_notes where note_id in ${cleared}`,
    `delete from note_vectors where note_id in ${cleared}`,
    `delete from note_words where note_id in ${cleared}`,
    "delete from notes where writer = 'background'",
    "delete from noted_threads",
    `create trigger notes_are_kept before delete on notes begin
      select raise(abort, 'notes are never deleted');
    end`,
  ],
};
