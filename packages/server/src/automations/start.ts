import { randomUUID } from "node:crypto";

import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { Arrivals } from "@lumkin/api/events.ts";
import { ownerId } from "#people.ts";
import type { Line } from "#thread/chat.ts";
import { addInput } from "#thread/queue.ts";
import { startThread } from "#thread/threads.ts";

export const startRun = Effect.fnUntraced(function* (
  automationId: string,
  dueAt: number,
  now: number,
  given: {
    readonly text: string;
    readonly recent: ReadonlyArray<Line>;
    readonly arrivals?: typeof Arrivals.Type;
    readonly askedBy?: string | null;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const runId = randomUUID();
  const threadId = yield* startThread();
  const recent = given.recent.map(({ at, from, forwarded_from, text }) => ({
    at,
    from,
    ...(forwarded_from === undefined ? {} : { forwardedFrom: forwarded_from }),
    text,
  }));

  yield* sql`insert into automation_runs ${sql.insert({
    id: runId,
    automation_id: automationId,
    thread_id: threadId,
    due_at: dueAt,
    created_at: now,
  })}`;
  yield* addInput({
    threadId,
    data: {
      authorId: given.askedBy ?? (yield* ownerId()),
      automationId,
      content: [{ type: "text", text: given.text }],
      ...(recent.length === 0 ? {} : { recent }),
      ...(given.arrivals === undefined ? {} : { arrivals: given.arrivals }),
    },
  });

  return { runId, threadId };
});
