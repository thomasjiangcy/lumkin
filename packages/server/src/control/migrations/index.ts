import type { Migration } from "#database/migrator.ts";
import { members } from "./0001-members.ts";
import { operator } from "./0002-operator.ts";

export const migrations: ReadonlyArray<Migration> = [members, operator];
