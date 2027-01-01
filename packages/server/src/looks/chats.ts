import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { placeFor } from "#notifications/place.ts";
import { ownerName } from "#people.ts";
import type { Automation } from "#automations/automations.ts";
import { type Line, linesIn } from "#thread/chat.ts";
import { readTurns } from "#thread/events.ts";
import { isPrivate } from "#thread/kind.ts";
import { withoutRefused } from "#thread/refused.ts";
import { isWorking } from "#thread/states.ts";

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
    cross join events on events.thread_id = threads.id
      and events.seq > coalesce(planned_threads.up_to, 0)
      and events.type = 'input' and events.data ->> 'automationId' is null
    where ${look.private ? sql.literal(isPrivate) : sql`threads.id = ${look.threadId}`}
      and not ${sql.literal(isWorking("threads.id"))}
    group by threads.id
  `;
});

export const seenChats = Effect.fnUntraced(function* (chats: ReadonlyArray<Chat>) {
  const sql = yield* SqlClient.SqlClient;

  for (const { threadId, upTo } of chats) {
    yield* sql`
      insert into planned_threads ${sql.insert({ thread_id: threadId, up_to: upTo })}
      on conflict (thread_id) do update set up_to = excluded.up_to
    `;
  }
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
  const lines: Array<Line> = [];

  for (const threadId of new Set([
    look.threadId,
    yield* placeFor(look.threadId),
    ...latest.map((each) => each.threadId),
  ])) {
    const events = withoutRefused(yield* readTurns(threadId, { turns: mostRecent }));

    lines.push(...linesIn(events, name));
  }

  return lines
    .filter(({ text }) => text !== "")
    .toSorted((a, b) => a.id - b.id)
    .slice(-mostRecent);
});
