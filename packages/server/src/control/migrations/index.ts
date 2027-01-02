import type { Migration } from "#database/migrator.ts";
import { members } from "./0001-members.ts";
import { operator } from "./0002-operator.ts";
import { pushDevices } from "./0003-push-devices.ts";
import { nooks } from "./0004-nooks.ts";
import { sentOnAnyChannel } from "./0005-sent-on-any-channel.ts";
import { siteVisits } from "./0006-site-visits.ts";
import { nooksPosted } from "./0007-nooks-posted.ts";
import { machines } from "./0008-machines.ts";
import { sharedMachines } from "./0009-shared-machines.ts";
import { snapshots } from "./0010-snapshots.ts";
import { snapshotPackages } from "./0011-snapshot-packages.ts";
import { sentPolls } from "./0012-sent-polls.ts";
import { sessionPasskeys } from "./0013-session-passkeys.ts";
import { passkeyDevices } from "./0014-passkey-devices.ts";
import { relayedDevices } from "./0015-relayed-devices.ts";

export const migrations: ReadonlyArray<Migration> = [
  members,
  operator,
  pushDevices,
  nooks,
  sentOnAnyChannel,
  siteVisits,
  nooksPosted,
  machines,
  sharedMachines,
  snapshots,
  snapshotPackages,
  sentPolls,
  sessionPasskeys,
  passkeyDevices,
  relayedDevices,
];
