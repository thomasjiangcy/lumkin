import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";

const Kind = Schema.Literals(["main", "private", "shared", "automation", "shared-automation"]);

export type Kind = typeof Kind.Type;

export const inGroup = (kind: Kind) => kind === "shared" || kind === "shared-automation";

const readKind = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({ kind: Kind, home: Schema.NullOr(Id) }),
    execute: (id) => sql`
      select case
        when threads.main = 1 or parent.main = 1 then 'main'
        when external_threads.audience = 'private' then 'private'
        when automation_runs.id is not null then 'automation'
        else 'shared'
      end as kind, automations.thread_id as home
      from threads
      left join events on events.id = threads.parent_event_id
      left join threads as parent on parent.id = events.thread_id
      left join external_threads on external_threads.thread_id = threads.id
      left join automation_runs on automation_runs.thread_id = threads.id
      left join automations on automations.id = automation_runs.automation_id
      where threads.id = ${id}
    `,
  });

  return yield* find(threadId);
});

export const kindOf = Effect.fn("threads.kindOf")(function* (threadId: string) {
  const { kind, home } = yield* readKind(threadId);

  return home !== null && inGroup((yield* readKind(home)).kind) ? "shared-automation" : kind;
});
