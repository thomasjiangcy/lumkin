import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";

/**
 * Applied in this order. Only add to the end. Databases record each migration's `name`, so a name
 * never changes, even where it no longer matches its file's.
 */
export const migrations: ReadonlyArray<Migration> = [schema, firstRows];
