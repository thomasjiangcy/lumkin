import type { Migration } from "#database/migrator.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { setups } from "./0003-setups.ts";
import { setupSections } from "./0004-setup-sections.ts";

export const migrations: ReadonlyArray<Migration> = [schema, firstRows, setups, setupSections];
