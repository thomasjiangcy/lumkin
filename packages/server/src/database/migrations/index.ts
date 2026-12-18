import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { projections } from "./0003-projections.ts";
import { askResults } from "./0004-ask-results.ts";

export const migrations: ReadonlyArray<Migration> = [schema, firstRows, projections, askResults];
