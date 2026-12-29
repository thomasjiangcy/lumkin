import { randomUUID } from "node:crypto";

import { Clock, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Offer } from "./offer.ts";

export const OfferMade = Schema.Struct({ offer: Offer, about: Schema.String });
export type OfferMade = typeof OfferMade.Type;

export const inPrivate = `offers.thread_id not in (
  select thread_id from external_threads where audience = 'shared'
)`;

export const offeredSince = Effect.fnUntraced(function* (time: number) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from offers where created_at > ${time} and ${sql.literal(inPrivate)} limit 1
  `;

  return found.length > 0;
});

export const heldOffers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ readonly id: string }>`
    select held_id as id from offers where held_id is not null
  `;

  return new Set(found.map(({ id }) => id));
});

export const recordOffers = Effect.fn("offers.record")(function* (
  threadId: string,
  offers: ReadonlyArray<OfferMade>,
  heldId: string | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  for (const { offer, about } of offers) {
    yield* sql`insert into offers ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      offer,
      about,
      held_id: heldId,
      created_at: now,
    })}`;
  }
});
