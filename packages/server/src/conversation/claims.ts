import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { ClaimLost } from "./events.ts";

export const claimLasts = Duration.seconds(30);

const Claim = Schema.Struct({ id: Schema.Int, conversationId: Schema.Int });

export type Claim = typeof Claim.Type;

const expiry = Effect.map(Clock.currentTimeMillis, (now) => ({
  now,
  expiresAt: now + Duration.toMillis(claimLasts),
}));

/** Takes the conversation that has something to do, is not claimed, and was active longest ago. */
export const claimConversation = Effect.fn("claims.claim")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { now, expiresAt } = yield* expiry;
  const claim = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Claim,
    execute: () => sql`
      with latest as (
        select conversation_id, max(id) as id from events group by conversation_id
      ),
      ready as (
        select conversation_id from inbox
        union
        select latest.conversation_id from latest join events on events.id = latest.id
        where events.type <> ${turnFinished}
      )
      insert or replace into claims (conversation_id, expires_at)
      select ready.conversation_id, ${expiresAt}
      from ready left join latest on latest.conversation_id = ready.conversation_id
      where not exists (
        select 1 from claims
        where claims.conversation_id = ready.conversation_id and claims.expires_at > ${now}
      )
      order by latest.id
      limit 1
      returning id, conversation_id as conversationId
    `,
  });

  return yield* claim(undefined);
});

/** Does nothing if another worker has claimed the conversation since. */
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
      returning id, conversation_id as conversationId
    `,
  });

  if (Option.isNone(yield* renew(undefined))) {
    return yield* new ClaimLost({ conversationId: claim.conversationId });
  }
});
