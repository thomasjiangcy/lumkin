import type { Migration } from "#database/migrator.ts";
import { versions } from "./0001-versions.ts";

export const migrations: ReadonlyArray<Migration> = [versions];
