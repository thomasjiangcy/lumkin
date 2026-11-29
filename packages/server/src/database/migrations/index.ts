import type { Migration } from "#database/migrator.ts";
import { threads } from "./0001-threads.ts";
import { events } from "./0002-events.ts";
import { inbox } from "./0003-inbox.ts";
import { claims } from "./0004-claims.ts";
import { idempotencyKeys } from "./0005-idempotency-keys.ts";
import { files } from "./0006-files.ts";
import { passkeyLinks } from "./0007-passkey-links.ts";
import { passkeys } from "./0008-passkeys.ts";
import { sessions } from "./0009-sessions.ts";
import { mainThread } from "./0010-main-thread.ts";

/**
 * Applied in this order. Only add to the end. Databases record each migration's `name`, so a name
 * never changes, even where it no longer matches its file's.
 */
export const migrations: ReadonlyArray<Migration> = [
  threads,
  events,
  inbox,
  claims,
  idempotencyKeys,
  files,
  passkeyLinks,
  passkeys,
  sessions,
  mainThread,
];
