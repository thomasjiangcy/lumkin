import type { Migration } from "#database/migrator.ts";
import { members } from "./0001-members.ts";
import { owner } from "./0002-owner.ts";

export const migrations: ReadonlyArray<Migration> = [members, owner];
