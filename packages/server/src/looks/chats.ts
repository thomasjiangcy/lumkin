import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { ownerName } from "#people.ts";
import type { Automation } from "#automations/automations.ts";
import { type Line, linesIn } from "#thread/chat.ts";
import { readHistory } from "#thread/events.ts";
import { isPrivate } from "#thread/kind.ts";
import { setDone } from "#thread/quiet.ts";

const mostRecent = 30;

interface Chat {
  readonly threadId: string;
  readonly lastAt: number;
  readonly upTo: number;
}

export const chatsSinceLook = Effect.fnUntraced(function* (look: Automation) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<Chat>`
    select threads.id as threadId, max(events.created_at) as lastAt, max(events.seq) as upTo
    from threads
    left join external_threads on external_threads.thread_id = threads.id
    left join planned_threads on planned_threads.thread_id = threads.id
    join events on events.thread_id = threads.id
      and events.seq > coalesce(planned_threads.up_to, 0)
      and events.type = 'input' and events.data ->> 'automationId' is null
    where ${look.private ? sql.literal(isPrivate) : sql`threads.id = ${look.threadId}`}
      and (select type from events where thread_id = threads.id order by seq desc limit 1)
        = ${turnFinished}
    group by threads.id
  `;
});

export const seenChats = (chats: ReadonlyArray<Chat>) =>
  Effect.forEach(chats, ({ threadId, upTo }) => setDone("planned_threads", threadId, upTo), {
    discard: true,
  });

const latestPrivate = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{ readonly threadId: string }>`
    select distinct threadId from (
      select events.thread_id as threadId from events
      join threads on threads.id = events.thread_id
      left join external_threads on external_threads.thread_id = threads.id
      where events.type = 'input' and events.data ->> 'automationId' is null
        and ${sql.literal(isPrivate)}
      order by events.seq desc limit ${mostRecent}
    )
  `;
});

export const latestMessages = Effect.fnUntraced(function* (look: Automation) {
  const latest = look.private ? yield* latestPrivate() : [];
  const name = (yield* ownerName()) ?? "The owner";
  const lines = new Map<number, Line>();

  for (const threadId of new Set([look.threadId, ...latest.map((each) => each.threadId)])) {
    for (const line of linesIn(yield* readHistory(threadId), name)) {
      lines.set(line.id, line);
    }
  }

  return [...lines.values()]
    .filter(({ text }) => text !== "")
    .toSorted((a, b) => a.id - b.id)
    .slice(-mostRecent);
});
