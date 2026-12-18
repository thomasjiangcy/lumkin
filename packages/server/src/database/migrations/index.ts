import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { keptTables } from "./0003-kept-tables.ts";

export const migrations: ReadonlyArray<Migration> = [schema, firstRows, keptTables];
