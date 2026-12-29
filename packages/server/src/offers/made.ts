import { randomUUID } from "node:crypto";

import { Clock, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Offer } from "./offer.ts";

export const OfferMade = Schema.Struct({ offer: Offer, about: Schema.String });
export type OfferMade = typeof OfferMade.Type;

export const recordOffers = Effect.fn("offers.record")(function* (
  threadId: string,
  offers: ReadonlyArray<OfferMade>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  for (const { offer, about } of offers) {
    yield* sql`insert into offers ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      offer,
      about,
      created_at: now,
    })}`;
  }
});
