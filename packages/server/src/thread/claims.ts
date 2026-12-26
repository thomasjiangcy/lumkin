import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { ClaimLost } from "./events.ts";

export const claimLasts = Duration.seconds(30);

const Claim = Schema.Struct({ id: Id, threadId: Id });

export type Claim = typeof Claim.Type;

const expiry = Effect.map(Clock.currentTimeMillis, (now) => ({
  now,
  expiresAt: now + Duration.toMillis(claimLasts),
}));

export const claimThread = Effect.fn("claims.claim")(function* (stopping?: string) {
  const sql = yield* SqlClient.SqlClient;
  const { now, expiresAt } = yield* expiry;
  const wanted =
    stopping === undefined
      ? sql`not exists (
          select 1 from threads join events as parent on parent.id = threads.parent_event_id
          where threads.id = ready.thread_id and threads.handed_off = 0
          and not exists (
            select 1 from events
            where events.thread_id = parent.thread_id and events.type = ${turnFinished}
            and events.seq > parent.seq
          )
        )`
      : sql`ready.thread_id = ${stopping}`;
  const claim = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Claim,
    execute: () => sql`
      with latest as (
        select thread_id, max(seq) as seq from events group by thread_id
      ),
      ready as (
        select thread_id from queue
        union
        select thread_id from asks where answer is not null
        union
        select automations.thread_id from automation_messages
        join automation_runs on automation_runs.id = automation_messages.run_id
        join automations on automations.id = automation_runs.automation_id
        where automation_messages.event_id is null
        union
        select automations.thread_id from automation_failures
        join automation_runs on automation_runs.id = automation_failures.run_id
        join automations on automations.id = automation_runs.automation_id
        where automation_failures.event_id is null
        union
        select latest.thread_id from latest join events on events.seq = latest.seq
        where events.type <> ${turnFinished}
        union
        select id from threads
        where handed_off = 1 and not exists (select 1 from events where events.thread_id = threads.id)
      )
      insert or replace into claims (id, thread_id, expires_at)
      select ${randomUUID()}, ready.thread_id, ${expiresAt}
      from ready left join latest on latest.thread_id = ready.thread_id
      where not exists (
        select 1 from claims
        where claims.thread_id = ready.thread_id and claims.expires_at > ${now}
      )
      and ${wanted}
      order by latest.seq
      limit 1
      returning id, thread_id as threadId
    `,
  });

  return yield* claim(undefined);
});

export const claimForFirstMessage = Effect.fn("claims.claimForFirstMessage")(function* (
  threadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { expiresAt } = yield* expiry;
  const claim = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Claim,
    execute: () => sql`
      insert into claims (id, thread_id, expires_at)
      select ${randomUUID()}, id, ${expiresAt} from threads
      where id = ${threadId}
      and not exists (select 1 from events)
      and not exists (select 1 from queue)
      and not exists (select 1 from claims where thread_id = threads.id)
      returning id, thread_id as threadId
    `,
  });

  return yield* claim(undefined);
});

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
