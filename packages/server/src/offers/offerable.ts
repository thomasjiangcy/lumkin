import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { neverSetUp } from "#backups/suggesting.ts";
import { CalendarServices } from "#calendar/services.ts";
import { Connectors } from "#connections/connectors.ts";
import { isOperator } from "#control/members.ts";
import { sharedSetting } from "#control/settings.ts";
import { EmailServices } from "#email/services.ts";
import { NookSetups } from "#external/nook-setups.ts";
import { groupsHere } from "#external/threads.ts";
import { Member } from "#member/member.ts";
import { nooksOf } from "#nooks/nooks.ts";
import { reachable } from "#notifications/reach.ts";
import { inGroup, isAutomation, type Kind } from "#thread/kind.ts";
import { isRecent, offersMadeIn, type StoredOffer } from "./made.ts";
import { aboutOffers, type Offer } from "./offer.ts";

export interface Offerable {
  readonly offer: Offer;
  readonly used: boolean;
  readonly accounts?: ReadonlyArray<string>;
  readonly offeredFor: ReadonlyArray<string>;
}

type State = "unused" | "used" | "unavailable";

type States = ReadonlyArray<readonly [Offer, State, ReadonlyArray<string>?]>;

const usedIf = (used: boolean): State => (used ? "used" : "unused");

interface Accounts {
  readonly all: ReadonlyArray<string>;
  readonly allowed: ReadonlyArray<string>;
}

const usedIn = ({ allowed }: Accounts) => usedIf(allowed.length > 0);

const shownFrom = ({ all, allowed }: Accounts) => (allowed.length > 0 ? allowed : all);

const isSettled = (offer: StoredOffer, now: number) =>
  offer.answer === "no" ||
  isRecent(offer, now) ||
  (offer.answer === "yes" && aboutOffers[offer.offer].hasManyUses === true);

const hasRepeatingWork = Effect.fnUntraced(function* (group: string | null) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from automations
    left join external_threads on external_threads.thread_id = automations.thread_id
    where automations.made_by = 'owner' and automations.instructions is not null
      and json_extract(automations.trigger, '$.kind') = 'repeat'
      and ${
        group === null
          ? sql`coalesce(external_threads.audience, 'private') = 'private'`
          : sql`automations.thread_id = ${group}`
      }
    limit 1
  `;

  return found.length > 0;
});

const hasChosenAmbientMode = Effect.fnUntraced(function* (group: string) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from group_settings
    join external_threads on external_threads.id = group_settings.external_thread_id
    where external_threads.thread_id = ${group} and group_settings.key = 'group.ambient_mode'
  `;

  return found.length > 0;
});

const canConnect = Effect.gen(function* () {
  const ready = yield* Effect.filter(yield* Connectors, ({ brings = [], blockedReason }) =>
    brings.length === 0
      ? Effect.succeed(false)
      : Effect.map(blockedReason ?? Effect.succeedNone, Option.isNone),
  );

  return ready.flatMap(({ brings = [] }) => brings);
});

const emailIn = Effect.gen(function* () {
  const accounts = (yield* Effect.forEach(yield* EmailServices, ({ accounts }) => accounts)).flat();

  return {
    all: accounts.map(({ account }) => account),
    allowed: accounts.flatMap(({ account, permissions }) =>
      permissions.includes("read_email") ? [account] : [],
    ),
  };
});

const calendarsIn = Effect.gen(function* () {
  const each = yield* Effect.forEach((yield* CalendarServices).values(), ({ accounts, allowed }) =>
    Effect.gen(function* () {
      const all = yield* accounts;

      return {
        all,
        allowed: yield* Effect.filter(all, (account) =>
          Effect.isSuccess(allowed(account, "read_calendars")),
        ),
      };
    }),
  );

  return {
    all: each.flatMap(({ all }) => all),
    allowed: each.flatMap(({ allowed }) => allowed),
  };
});

const groupsCantOpenNooks = Effect.gen(function* () {
  const { isKnownMissing } = yield* NookSetups;
  const providers = new Set((yield* groupsHere()).map(({ provider }) => provider));
  const missing = yield* Effect.filter([...providers], isKnownMissing);

  return missing.length > 0 && Option.isNone(yield* sharedSetting("nooks.asked"));
});

const inGroupChat = Effect.fnUntraced(function* (group: string) {
  const states: States = [
    ["ambient_mode", usedIf(yield* hasChosenAmbientMode(group))],
    ["schedule", usedIf(yield* hasRepeatingWork(group))],
  ];

  return states;
});

const byOwner = Effect.fnUntraced(function* (kind: Kind) {
  const connectable = yield* canConnect;
  const { id } = yield* Member;
  const email = yield* emailIn;
  const calendars = yield* calendarsIn;
  const hasNooks = (yield* nooksOf(id)).length > 0;
  const runsThis = !isAutomation(kind) && (yield* isOperator);
  const ifConnectable = (what: "email" | "calendar" | "phone", state: State): State =>
    connectable.includes(what) ? state : "unavailable";
  const states: States = [
    ["email", ifConnectable("email", usedIn(email)), shownFrom(email)],
    ["calendar", ifConnectable("calendar", usedIn(calendars)), shownFrom(calendars)],
    ["phone", ifConnectable("phone", usedIf((yield* reachable).length > 0))],
    ["schedule", usedIf(yield* hasRepeatingWork(null))],
    ["nook", usedIf(hasNooks)],
    [
      "group_nooks",
      runsThis && hasNooks && (yield* groupsCantOpenNooks) ? "unused" : "unavailable",
    ],
    ["backups", runsThis ? usedIf(!(yield* neverSetUp)) : "unavailable"],
  ];

  return states;
});

export const offerableIn = Effect.fn("offers.offerableIn")(function* (
  threadId: string,
  kind: Kind,
) {
  const group = inGroup(kind) ? threadId : null;
  const now = yield* Clock.currentTimeMillis;
  const made = yield* offersMadeIn(group);
  const states = yield* group === null ? byOwner(kind) : inGroupChat(group);

  return states.flatMap(([offer, state, accounts = []]): ReadonlyArray<Offerable> => {
    const { hasManyUses = false, withAnotherAccount } = aboutOffers[offer];
    const used = state === "used";
    const again = hasManyUses || (used && withAnotherAccount !== undefined);
    const settled = made.filter((each) => each.offer === offer && isSettled(each, now));
    const fits = state === "unused" || (used && again && !isAutomation(kind));

    return fits && (settled.length === 0 || again)
      ? [
          {
            offer,
            used,
            offeredFor: settled.map(({ about }) => about),
            ...(accounts.length === 0 ? {} : { accounts }),
          },
        ]
      : [];
  });
});
