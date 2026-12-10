import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { ClaimLost } from "./events.ts";

export const claimLasts = Duration.seconds(30);

const Claim = Schema.Struct({ id: Schema.Int, threadId: Schema.Int });

export type Claim = typeof Claim.Type;

const expiry = Effect.map(Clock.currentTimeMillis, (now) => ({
  now,
  expiresAt: now + Duration.toMillis(claimLasts),
}));

/**
 * Takes the thread that has something to do, is not claimed, isn't waiting for the owner or for
 * main, and was active longest ago.
 */
export const claimThread = Effect.fn("claims.claim")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { now, expiresAt } = yield* expiry;
  const claim = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Claim,
    execute: () => sql`
      with latest as (
        select thread_id, max(id) as id from events group by thread_id
      ),
      ready as (
        select thread_id from queue
        union
        select latest.thread_id from latest join events on events.id = latest.id
        where events.type <> ${turnFinished}
        union
        -- Handed a message, before it has answered.
        select id from threads
        where handed_off = 1 and not exists (select 1 from events where events.thread_id = threads.id)
      )
      insert or replace into claims (thread_id, expires_at)
      select ready.thread_id, ${expiresAt}
      from ready left join latest on latest.thread_id = ready.thread_id
      where not exists (
        select 1 from claims
        where claims.thread_id = ready.thread_id and claims.expires_at > ${now}
      )
      -- Its turn waits for the owner, until they answer or connect what was asked for.
      and not exists (
        select 1 from asks where asks.thread_id = ready.thread_id and asks.answer is null
      )
      -- A thread waits for main to finish the turn its message is in, which it then reads, unless
      -- it was handed the message, and reads only up to it.
      and not exists (
        select 1 from threads join events as parent on parent.id = threads.parent_event_id
        where threads.id = ready.thread_id and threads.handed_off = 0
        and not exists (
          select 1 from events
          where events.thread_id = parent.thread_id and events.type = ${turnFinished}
          and events.id > parent.id
        )
      )
      order by latest.id
      limit 1
      returning id, thread_id as threadId
    `,
  });

  return yield* claim(undefined);
});

/**
 * How long until the soonest claim that was held at `since` runs out, if one was: no time at all
 * if it has already. Its thread may need a worker then, if the one holding it stopped renewing it.
 */
export const nextExpiry = Effect.fn("claims.nextExpiry")(function* (since: number) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const soonest = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ expiresAt: Schema.NullOr(Schema.Int) }),
    execute: () => sql`
      select min(expires_at) as expiresAt from claims where expires_at > ${since}
    `,
  });
  const { expiresAt } = yield* soonest(undefined);

  return Option.map(Option.fromNullOr(expiresAt), (at) => Duration.millis(Math.max(0, at - now)));
});

/** Does nothing if another worker has claimed the thread since. */
export const releaseClaim = Effect.fn("claims.release")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from claims where id = ${claim.id}`;
});

export const renewClaim = Effect.fn("claims.renew")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;
  const { expiresAt } = yield* expiry;
  const renew = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Claim,
    execute: () => sql`
      update claims set expires_at = ${expiresAt} where id = ${claim.id}
      returning id, thread_id as threadId
    `,
  });

  if (Option.isNone(yield* renew(undefined))) {
    return yield* new ClaimLost({ threadId: claim.threadId });
  }
});
