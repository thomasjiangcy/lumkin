import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { setups } from "./0003-setups.ts";
import { notes } from "./0004-notes.ts";
import { clearBackgroundNotes } from "./0005-clear-background-notes.ts";

export const migrations: ReadonlyArray<Migration> = [
  schema,
  firstRows,
  setups,
  notes,
  clearBackgroundNotes,
];
