import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { UpcomingEvent } from "@lumkin/api/events.ts";
import { Id } from "@lumkin/api/ids.ts";
import { isInApp } from "#thread/kind.ts";
import { hasFailed, isReply } from "#thread/states.ts";

const Parts = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) })),
);

const Row = Schema.Struct({
  id: Id,
  seq: Schema.Int,
  threadId: Id,
  main: Schema.BooleanFromBit,
  kind: Schema.Literals(["answer", "message", "card", "reminder", "failed"]),
  name: Schema.NullOr(Schema.String),
  note: Schema.BooleanFromBit,
  content: Schema.NullOr(Parts),
  about: Schema.NullOr(Schema.fromJsonString(UpcomingEvent)),
  topic: Schema.NullOr(Parts),
  createdAt: Schema.Int,
});

const textOf = (parts: typeof Parts.Type | null) =>
  (parts ?? [])
    .flatMap(({ type, text }) => (type === "text" && text ? [text] : []))
    .join("\n\n")
    .trim();

export const unreadSince = Effect.fn("notifications.unreadSince")(function* (
  since: number,
  which: "not told yet" | "told or not",
) {
  const sql = yield* SqlClient.SqlClient;
  const toldUpTo = which === "not told yet" ? "coalesce(threads.notified_up_to, 0)" : "0";
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Row,
    execute: (since) => sql`
      select events.id, events.seq, events.thread_id as threadId, threads.main is not null as main,
        case
          when events.type in ('turn-finished', 'run-failed') then 'failed'
          when events.type <> 'sent' then 'answer'
          when events.data -> 'card' is not null then 'card'
          when events.data ->> 'automationId' is not null
            and events.data ->> 'runThreadId' is null then 'reminder'
          else 'message'
        end as kind,
        case when events.data -> 'card' is not null then events.data ->> '$.card.group'
          else events.data ->> 'name' end as name,
        exists (select 1 from held_actions where id = events.data ->> '$.card.id'
          and action ->> '$.record.kind' = 'note') as note,
        events.data -> 'content' as content,
        events.data -> 'event' as about,
        (select asked.data -> 'content' from events as asked
          where asked.id = threads.parent_event_id) as topic,
        events.created_at as createdAt
      from threads cross join events on events.thread_id = threads.id
      where events.created_at >= ${since} and ${sql.literal(isInApp)}
        and events.seq > max(coalesce(threads.read_up_to, 0), ${sql.literal(toldUpTo)})
        and (events.type = 'sent' or ${sql.literal(isReply)} or ${sql.literal(hasFailed)})
      order by events.seq
    `,
  });

  return (yield* find(since))
    .map(({ content, topic, ...row }) => ({ ...row, text: textOf(content), topic: textOf(topic) }))
    .filter(({ kind, text, about }) => kind === "failed" || text !== "" || about !== null);
});

export type Unread = Effect.Success<ReturnType<typeof unreadSince>>[number];

export const notifiedUpTo = Effect.fn("notifications.notifiedUpTo")(function* (
  threadId: string,
  seq: number,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update threads set notified_up_to = max(coalesce(notified_up_to, 0), ${seq})
    where id = ${threadId}
  `;
});
