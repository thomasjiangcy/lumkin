import type { Control } from "#control/control.ts";
import type { Migration } from "#database/migrator.ts";
import type { Member } from "#member/member.ts";
import { schema } from "./0001-schema.ts";
import { firstRows } from "./0002-first-rows.ts";
import { setups } from "./0003-setups.ts";
import { notes } from "./0004-notes.ts";
import { readOnlyAutomations } from "./0005-read-only-automations.ts";
import { ownAutomations } from "./0006-own-automations.ts";
import { arrivals } from "./0007-arrivals.ts";
import { looks } from "./0008-looks.ts";
import { eventVisibility } from "./0009-event-visibility.ts";
import { checkedNotes } from "./0010-checked-notes.ts";
import { groupNames } from "./0011-group-names.ts";
import { notesReadTogether } from "./0012-notes-read-together.ts";
import { notified } from "./0013-notified.ts";
import { messagePlaces } from "./0014-message-places.ts";
import { nookBuilds } from "./0015-nook-builds.ts";
import { groupSettings } from "./0016-group-settings.ts";
import { heldActions } from "./0017-held-actions.ts";
import { offers } from "./0018-offers.ts";
import { heldOffers } from "./0019-held-offers.ts";
import { privateLooks } from "./0020-private-looks.ts";
import { lastingAccess } from "./0021-lasting-access.ts";
import { machineSetup } from "./0022-machine-setup.ts";
import { cardsDrawnAgain } from "./0023-cards-drawn-again.ts";
import { ownMessages } from "./0024-own-messages.ts";
import { machinesInControl } from "./0025-machines-in-control.ts";
import { whoAsked } from "./0026-who-asked.ts";
import { oneQueue } from "./0027-one-queue.ts";
import { deletedMessages } from "./0028-deleted-messages.ts";
import { sharedHistory } from "./0029-shared-history.ts";
import { externalResponses } from "./0030-external-responses.ts";
import { scripts } from "./0031-scripts.ts";
import { appearances } from "./0032-appearances.ts";
import { offerAnswers } from "./0033-offer-answers.ts";
import { drawings } from "./0034-drawings.ts";
import { separateNotes } from "./0035-separate-notes.ts";
import { cardsShowNotes } from "./0036-cards-show-notes.ts";
import { callsById } from "./0037-calls-by-id.ts";
import { scriptsSayIfTheyPost } from "./0038-scripts-say-if-they-post.ts";
import { work } from "./0039-work.ts";

export const migrations: ReadonlyArray<Migration<Control | Member>> = [
  schema,
  firstRows,
  setups,
  notes,
  readOnlyAutomations,
  ownAutomations,
  arrivals,
  looks,
  eventVisibility,
  checkedNotes,
  groupNames,
  notesReadTogether,
  notified,
  messagePlaces,
  nookBuilds,
  groupSettings,
  heldActions,
  offers,
  heldOffers,
  privateLooks,
  lastingAccess,
  machineSetup,
  cardsDrawnAgain,
  ownMessages,
  machinesInControl,
  whoAsked,
  oneQueue,
  deletedMessages,
  sharedHistory,
  externalResponses,
  scripts,
  appearances,
  offerAnswers,
  drawings,
  separateNotes,
  cardsShowNotes,
  callsById,
  scriptsSayIfTheyPost,
  work,
];
