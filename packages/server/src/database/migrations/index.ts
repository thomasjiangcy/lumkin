import type { Migration } from "../migrator.ts";
import { events } from "./0001_events.ts";
import { inbox } from "./0002_inbox.ts";

/** Applied in this order. Only add to the end. */
export const migrations: ReadonlyArray<Migration> = [events, inbox];
