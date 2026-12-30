import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ModelFailure } from "@lumkin/api/events.ts";
import { ownersWords } from "#words.ts";
import { failedInARow } from "./outcomes.ts";
import { giveBack } from "#looks/failed.ts";
import { placeFor } from "#notifications/place.ts";
import { addToQueueOnce } from "#thread/queue.ts";

const tellsAfter = 2;

const Failed = Schema.Struct({
  automationId: Id,
  name: Schema.String,
  home: Id,
  looksFor: Schema.NullOr(Id),
  group: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.fromJsonString(ModelFailure)),
  lentBy: Schema.NullOr(Id),
});

export const recordFailure = Effect.fn("automations.recordFailure")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Failed,
    execute: (id) => sql`
      with last as (
        select data from events where thread_id = ${id} and type = 'model-responded'
        order by seq desc limit 1
      )
      select automations.id as automationId, automations.name, automations.thread_id as home,
        automations.trigger ->> 'group' as looksFor,
        (select external_threads.name from external_threads
          where external_threads.thread_id = automations.trigger ->> 'group') as "group",
        (select data -> 'error' from last) as error, (select data ->> 'lentBy' from last) as lentBy
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      where automation_runs.thread_id = ${id} and automations.deleted_at is null
        and (automations.made_by = 'owner' or automations.trigger ->> 'kind' = 'private-looks')
    `,
  });

  for (const failed of yield* find(threadId)) {
    const { automationId, home, looksFor, group, error, lentBy } = failed;

    if (looksFor !== null && (yield* failedInARow(automationId)) !== tellsAfter) {
      continue;
    }
    const words = yield* ownersWords;
    const name =
      looksFor === null
        ? failed.name
        : group === null
          ? words.looksForAGroup
          : words.looksForGroup({ group });
    const why = error === null ? {} : { error };

    yield* addToQueueOnce(`failed:${threadId}`, yield* placeFor(home), {
      kind: "automation-failed",
      data: {
        automationId,
        name,
        runThreadId: threadId,
        ...(lentBy === null ? why : { lent: { by: lentBy, ...why } }),
      },
    });
  }
  yield* giveBack(threadId);
});
