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

/** Takes the thread that has something to do, is not claimed, and was active longest ago. */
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
        select thread_id from inbox
        union
        select latest.thread_id from latest join events on events.id = latest.id
        where events.type <> ${turnFinished}
      )
      insert or replace into claims (thread_id, expires_at)
      select ready.thread_id, ${expiresAt}
      from ready left join latest on latest.thread_id = ready.thread_id
      where not exists (
        select 1 from claims
        where claims.thread_id = ready.thread_id and claims.expires_at > ${now}
      )
      order by latest.id
      limit 1
      returning id, thread_id as threadId
    `,
  });

  return yield* claim(undefined);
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
