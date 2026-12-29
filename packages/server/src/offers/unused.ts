import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { neverSetUp } from "#backups/suggesting.ts";
import { CalendarServices } from "#calendar/services.ts";
import { Connectors } from "#connections/connectors.ts";
import { isOperator } from "#control/members.ts";
import { EmailServices } from "#email/services.ts";
import { Member } from "#member/member.ts";
import { nooksOf } from "#nooks/nooks.ts";
import { reachable } from "#notifications/reach.ts";
import { inGroup, isAutomation, type Kind } from "#thread/kind.ts";
import { inPrivate, OfferMade } from "./made.ts";
import type { Offer } from "./offer.ts";

export interface Unused {
  readonly offer: Offer;
  readonly offeredFor: ReadonlyArray<string>;
}

const canBeOfferedAgain: ReadonlyArray<Offer> = ["schedule", "nook"];

const offersMadeIn = Effect.fnUntraced(function* (group: string | null) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.NullOr(Id),
    Result: OfferMade,
    execute: (id) => sql`
      select offers.offer, offers.about from offers
      where ${id === null ? sql.literal(inPrivate) : sql`offers.thread_id = ${id}`}
      order by offers.created_at, offers.id
    `,
  });

  return yield* find(group);
});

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

const readsEmail = Effect.gen(function* () {
  const accounts = yield* Effect.forEach(yield* EmailServices, ({ accounts }) => accounts);

  return accounts.flat().some(({ permissions }) => permissions.includes("read_email"));
});

const seesCalendars = Effect.gen(function* () {
  const services = [...(yield* CalendarServices).values()];

  return (yield* Effect.forEach(services, ({ accounts }) => accounts)).flat().length > 0;
});

const unusedInGroup = Effect.fnUntraced(function* (group: string) {
  const unused: ReadonlyArray<readonly [Offer, boolean]> = [
    ["ambient_mode", !(yield* hasChosenAmbientMode(group))],
    ["schedule", !(yield* hasRepeatingWork(group))],
  ];

  return unused;
});

const unusedByOwner = Effect.fnUntraced(function* (kind: Kind) {
  const connectable = yield* canConnect;
  const { id } = yield* Member;
  const unused: ReadonlyArray<readonly [Offer, boolean]> = [
    ["email", connectable.includes("email") && !(yield* readsEmail)],
    ["calendar", connectable.includes("calendar") && !(yield* seesCalendars)],
    ["phone", connectable.includes("phone") && (yield* reachable).length === 0],
    ["schedule", !(yield* hasRepeatingWork(null))],
    ["nook", (yield* nooksOf(id)).length === 0],
    ["backups", !isAutomation(kind) && (yield* isOperator) && (yield* neverSetUp)],
  ];

  return unused;
});

export const unusedIn = Effect.fn("offers.unusedIn")(function* (threadId: string, kind: Kind) {
  const group = inGroup(kind) ? threadId : null;
  const made = yield* offersMadeIn(group);
  const unused = yield* group === null ? unusedByOwner(kind) : unusedInGroup(group);

  return unused.flatMap(([offer, isUnused]): ReadonlyArray<Unused> => {
    const offeredFor = made.flatMap((each) => (each.offer === offer ? [each.about] : []));

    return isUnused && (offeredFor.length === 0 || canBeOfferedAgain.includes(offer))
      ? [{ offer, offeredFor }]
      : [];
  });
});
