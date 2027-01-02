import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { GroupChat } from "#external/group-members.ts";

const Kind = Schema.Literals([
  "main",
  "private",
  "shared",
  "automation",
  "shared-automation",
  "nook",
  "work",
]);

export type Kind = typeof Kind.Type;

export const isInApp = `coalesce(threads.main = 1
  or exists (select 1 from events as asked join threads as asking on asking.id = asked.thread_id
    where asked.id = threads.parent_event_id and asking.main = 1), 0)`;

export const isPrivate = `(${isInApp} or coalesce(external_threads.audience = 'private', 0))`;

export const inGroup = (kind: Kind) => kind === "shared" || kind === "shared-automation";

export const isAutomation = (kind: Kind) => kind === "automation" || kind === "shared-automation";

const read = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Id,
    Result: Schema.Struct({
      kind: Kind,
      home: Schema.NullOr(Id),
      workspaceId: Schema.NullOr(Id),
      provider: Schema.NullOr(Schema.String),
      externalId: Schema.NullOr(Schema.String),
    }),
    execute: (id) => sql`
      select case
        when threads.main = 1 or parent.main = 1 then 'main'
        when external_threads.audience = 'private' then 'private'
        when automation_runs.id is not null then 'automation'
        when nook_builds.id is not null then 'nook'
        when work_pieces.thread_id is not null then 'work'
        else 'shared'
      end as kind, automations.thread_id as home, external_threads.workspace_id as workspaceId,
        external_threads.provider, external_threads.external_id as externalId
      from threads
      left join events on events.id = threads.parent_event_id
      left join threads as parent on parent.id = events.thread_id
      left join external_threads on external_threads.thread_id = threads.id
      left join automation_runs on automation_runs.thread_id = threads.id
      left join automations on automations.id = automation_runs.automation_id
      left join nook_builds on nook_builds.thread_id = threads.id
      left join work_pieces on work_pieces.thread_id = threads.id
      where threads.id = ${id}
    `,
  });

  return yield* find(threadId);
});

const placeOf = Effect.fnUntraced(function* (threadId: string) {
  const thread = yield* read(threadId);

  if (thread.home === null) {
    return thread;
  }
  const home = yield* read(thread.home);

  return inGroup(home.kind) ? { ...home, kind: "shared-automation" as const } : thread;
});

export const kindOf = Effect.fn("threads.kindOf")((threadId: string) =>
  Effect.map(placeOf(threadId), ({ kind }) => kind),
);

export const groupChatOf = Effect.fn("threads.groupChatOf")((threadId: string) =>
  Effect.map(placeOf(threadId), ({ kind, provider, externalId }): GroupChat | undefined =>
    inGroup(kind) && provider !== null && externalId !== null
      ? { provider, externalId }
      : undefined,
  ),
);

export const groupWorkspaceOf = Effect.fn("threads.groupWorkspaceOf")((threadId: string) =>
  Effect.map(placeOf(threadId), ({ kind, workspaceId }) =>
    inGroup(kind) ? Option.some(workspaceId ?? threadId) : Option.none(),
  ),
);
