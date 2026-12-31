import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Offer } from "./offer.ts";

export const OfferMade = Schema.Struct({ offer: Offer, about: Schema.String });
export type OfferMade = typeof OfferMade.Type;

export const Answer = Schema.Literals(["yes", "no"]);
export type Answer = typeof Answer.Type;

const StoredOffer = Schema.Struct({
  ...OfferMade.fields,
  id: Schema.String,
  answer: Schema.NullOr(Answer),
  createdAt: Schema.Int,
});
export type StoredOffer = typeof StoredOffer.Type;

const waits = Duration.toMillis("14 days");

export const isRecent = ({ createdAt }: Pick<StoredOffer, "createdAt">, now: number) =>
  createdAt > now - waits;

const inPrivate = `offers.thread_id not in (
  select thread_id from external_threads where audience = 'shared'
)`;

export const offersMadeIn = Effect.fnUntraced(function* (group: string | null) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.NullOr(Schema.String),
    Result: StoredOffer,
    execute: (id) => sql`
      select id, offer, about, answer, created_at as createdAt from offers
      where ${id === null ? sql.literal(inPrivate) : sql`offers.thread_id = ${id}`}
      order by created_at, id
    `,
  });

  return yield* find(group);
});

export const hasOffered = Effect.fn("offers.hasOffered")(function* (offer: Offer) {
  return (yield* offersMadeIn(null)).some((made) => made.offer === offer);
});

export const openOffersIn = Effect.fnUntraced(function* (group: string | null) {
  const now = yield* Clock.currentTimeMillis;

  return (yield* offersMadeIn(group)).filter(
    (offer) => offer.answer === null && isRecent(offer, now),
  );
});

export const answerOffer = Effect.fn("offers.answer")(function* (id: string, answer: Answer) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update offers set answer = ${answer} where id = ${id}`;
});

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
  offers: ReadonlyArray<OfferMade & { readonly answer?: Answer | null }>,
  heldId: string | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  for (const { offer, about, answer = null } of offers) {
    yield* sql`insert into offers ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      offer,
      about,
      answer,
      held_id: heldId,
      created_at: now,
    })}`;
  }
});
