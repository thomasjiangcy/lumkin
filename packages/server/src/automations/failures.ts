import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ModelFailure } from "@lumkin/api/events.ts";
import { lookAgainLater } from "#arrivals/looks.ts";

export const recordFailure = Effect.fn("automations.recordFailure")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into automation_failures (run_id, created_at)
    select automation_runs.id, ${createdAt} from automation_runs
    join automations on automations.id = automation_runs.automation_id
    where automation_runs.thread_id = ${threadId} and automations.deleted_at is null
      and automations.made_by = 'owner'
    on conflict do nothing
  `;
  yield* lookAgainLater(threadId);
});

export const waitingFailures = Effect.fn("automations.waitingFailures")(function* (
  threadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      runId: Id,
      automationId: Id,
      name: Schema.String,
      runThreadId: Id,
      error: Schema.NullOr(Schema.fromJsonString(ModelFailure)),
    }),
    execute: (id) => sql`
      select automation_runs.id as runId, automations.id as automationId, automations.name,
        automation_runs.thread_id as runThreadId,
        (select json_extract(events.data, '$.error') from events
          where events.thread_id = automation_runs.thread_id and events.type = 'model-responded'
          order by events.seq desc limit 1) as error
      from automation_failures
      join automation_runs on automation_runs.id = automation_failures.run_id
      join automations on automations.id = automation_runs.automation_id
      where automations.thread_id = ${id} and automation_failures.event_id is null
      order by automation_failures.created_at, automation_runs.id
    `,
  });

  return yield* find(threadId);
});

export const failureTold = Effect.fn("automations.failureTold")(function* (
  runId: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update automation_failures set event_id = ${eventId} where run_id = ${runId}`;
});
