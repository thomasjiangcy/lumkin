import type { Migration } from "#database/migrator.ts";
import { threads } from "./0001-threads.ts";
import { events } from "./0002-events.ts";
import { queue } from "./0003-queue.ts";
import { claims } from "./0004-claims.ts";
import { idempotencyKeys } from "./0005-idempotency-keys.ts";
import { files } from "./0006-files.ts";
import { passkeyLinks } from "./0007-passkey-links.ts";
import { passkeys } from "./0008-passkeys.ts";
import { sessions } from "./0009-sessions.ts";
import { mainThread } from "./0010-main-thread.ts";
import { secrets } from "./0011-secrets.ts";
import { asks } from "./0012-asks.ts";
import { mcpServers } from "./0013-mcp-servers.ts";
import { connectedAsks } from "./0014-connected-asks.ts";
import { threadParent } from "./0015-thread-parent.ts";
import { threadRead } from "./0016-thread-read.ts";
import { handedOff } from "./0017-handed-off.ts";
import { settings } from "./0018-settings.ts";
import { switchAsks } from "./0019-switch-asks.ts";
import { dropSwitchTo } from "./0020-drop-switch-to.ts";

/**
 * Applied in this order. Only add to the end. Databases record each migration's `name`, so a name
 * never changes, even where it no longer matches its file's.
 */
export const migrations: ReadonlyArray<Migration> = [
  threads,
  events,
  queue,
  claims,
  idempotencyKeys,
  files,
  passkeyLinks,
  passkeys,
  sessions,
  mainThread,
  secrets,
  asks,
  mcpServers,
  connectedAsks,
  threadParent,
  threadRead,
  handedOff,
  settings,
  switchAsks,
  dropSwitchTo,
];
