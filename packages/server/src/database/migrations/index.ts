import type { Migration } from "#database/migrator.ts";
import { events } from "./0001_events.ts";
import { inbox } from "./0002_inbox.ts";
import { claims } from "./0003_claims.ts";

/** Applied in this order. Only add to the end. */
export const migrations: ReadonlyArray<Migration> = [events, inbox, claims];
