import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { guestName } from "#people.ts";
import { openAsks } from "./asks.ts";
import { Event, firstEvent, readEvent, readEvents, readTurns, threadChanged } from "./events.ts";
import { findSent, recordSent } from "./idempotency-keys.ts";
import { addInput, waitingInputs } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";

export class ThreadNotFound extends Data.TaggedError("ThreadNotFound")<{
  readonly threadId: number;
}> {}

export const startThread = Effect.fn("threads.start")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`insert into threads (created_at) values (${createdAt}) returning id`,
  });

  const { id } = yield* insert(undefined);

  return id;
});

export class NotAMessage extends Data.TaggedError("NotAMessage")<{
  readonly eventId: number;
}> {}

const isMessage = (event: Event) =>
  event.type === "input" ||
  event.type === "sent" ||
  (event.type === "model-responded" && event.data.content.some((part) => part.type === "text"));

export const readMessage = Effect.fn("threads.readMessage")(function* (
  threadId: number,
  eventId: number,
) {
  const event = yield* readEvent(eventId);

  return Option.filter(event, (found) => found.threadId === threadId && isMessage(found));
});

export const readOutput = Effect.fn("threads.readOutput")(function* (
  threadId: number,
  eventId: number,
) {
  const event = yield* readEvent(eventId);

  return Option.flatMap(event, (found) =>
    found.threadId === threadId && found.type === "tool-finished"
      ? Option.some({ content: found.data.content })
      : Option.none(),
  );
});

export const startThreadOn = Effect.fn("threads.startOn")(function* (parentEventId: number) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const existing = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (id) => sql`select id from threads where parent_event_id = ${id}`,
  });
  const insert = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (id) => sql`
      insert into threads (parent_event_id, created_at) values (${id}, ${createdAt}) returning id
    `,
  });

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const found = yield* existing(parentEventId);
      if (Option.isSome(found)) {
        return found.value.id;
      }
      if (Option.isNone(yield* readMessage(yield* mainThread(), parentEventId))) {
        return yield* new NotAMessage({ eventId: parentEventId });
      }

      return (yield* insert(parentEventId)).id;
    }),
  );
});

export class CantHandOff extends Data.TaggedError("CantHandOff")<{ readonly why: string }> {}

export const handOff = Effect.fn("threads.handOff")(function* (
  fromThread: number,
  messageId: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const createdAt = yield* Clock.currentTimeMillis;
  const main = yield* mainThread();
  const message = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ answered: Schema.Int }),
    execute: (id) => sql`
      select exists (
        select 1 from events as later where later.thread_id = events.thread_id
        and later.type = ${turnFinished} and later.id > events.id
      ) as answered
      from events where id = ${id} and thread_id = ${main} and type = 'input'
    `,
  });
  const existing = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int, handedOff: Schema.Int }),
    execute: (id) =>
      sql`select id, handed_off as handedOff from threads where parent_event_id = ${id}`,
  });
  const insert = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (id) => sql`
      insert into threads (parent_event_id, handed_off, created_at)
      values (${id}, 1, ${createdAt}) returning id
    `,
  });

  if (fromThread !== main) {
    return yield* new CantHandOff({ why: "reply_in_thread works only in main." });
  }

  const id = yield* sql.withTransaction(
    Effect.gen(function* () {
      const found = yield* existing(messageId);
      if (Option.isSome(found)) {
        return found.value.handedOff === 1
          ? found.value.id
          : yield* new CantHandOff({ why: `Message ${messageId} has a thread already.` });
      }
      const event = yield* message(messageId);
      if (Option.isNone(event)) {
        return yield* new CantHandOff({
          why: `There's no message of the owner's with id ${messageId}.`,
        });
      }
      if (event.value.answered === 1) {
        return yield* new CantHandOff({
          why: `Message ${messageId} was answered in an earlier turn.`,
        });
      }

      return (yield* insert(messageId)).id;
    }),
  );

  yield* wake;
  yield* threadChanged(main);

  return id;
});

export const threadNumber = (id: number | "main") =>
  id === "main" ? mainThread() : Effect.succeed(id);

export const mainThread = Effect.fn("threads.main")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`select id from threads where main = 1`,
  });

  const { id } = yield* find(undefined);

  return id;
});

const ensureExists = Effect.fnUntraced(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (id) => sql`select id from threads where id = ${id}`,
  });

  if (Option.isNone(yield* find(threadId))) {
    return yield* new ThreadNotFound({ threadId });
  }
});

export class KeyUsedElsewhere extends Data.TaggedError("KeyUsedElsewhere")<{
  readonly threadId: number;
}> {}

const sentBefore = (idempotencyKey: string | undefined) =>
  idempotencyKey === undefined ? Effect.succeedNone : findSent(idempotencyKey);

const receive = Effect.fnUntraced(function* (
  threadId: number,
  authorId: number,
  content: typeof Content.Type,
  idempotencyKey: string | undefined,
) {
  const guest = yield* guestName(authorId);
  const { id, createdAt } = yield* addInput({
    threadId,
    data: {
      authorId,
      ...(Option.isNone(guest) ? {} : { authorName: guest.value }),
      content,
    },
  });

  if (idempotencyKey !== undefined) {
    yield* recordSent(idempotencyKey, { threadId, id, createdAt });
  }

  return { id, createdAt };
});

export const sendMessage = Effect.fn("threads.send")(function* (
  threadId: number,
  authorId: number,
  content: typeof Content.Type,
  idempotencyKey?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* ensureExists(threadId);
        const before = yield* sentBefore(idempotencyKey);

        if (Option.isNone(before)) {
          return yield* receive(threadId, authorId, content, idempotencyKey);
        }
        if (before.value.threadId !== threadId) {
          return yield* new KeyUsedElsewhere({ threadId: before.value.threadId });
        }

        return { id: before.value.id, createdAt: before.value.createdAt };
      }),
    )
    .pipe(Effect.tap(() => Effect.andThen(wake, threadChanged(threadId))));
});

const Parts = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      type: Schema.String,
      text: Schema.optionalKey(Schema.String),
      name: Schema.optionalKey(Schema.String),
    }),
  ),
);

const previewLength = 1000;

const preview = (parts: typeof Parts.Type) => {
  const text = parts.flatMap(({ type, text }) => (type === "text" && text ? [text] : []));
  const said = (
    text.length > 0
      ? text.join("\n\n")
      : parts.flatMap(({ name }) => (name ? [name] : [])).join(" ")
  ).trim();

  return said.length > previewLength ? `${said.slice(0, previewLength - 1)}…` : said;
};

const threadsOn = Effect.fnUntraced(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({
      id: Schema.Int,
      parentEventId: Schema.Int,
      replies: Schema.Int,
      latest: Schema.NullOr(Parts),
      working: Schema.Int,
      unread: Schema.Int,
      asking: Schema.Int,
    }),
    execute: (id) => sql`
      select threads.id, threads.parent_event_id as parentEventId,
        (select count(*) from events where events.thread_id = threads.id
          and (type in ('input', 'sent') or json_extract(data, '$.stopReason') = 'stop'))
          + (select count(*) from queue where queue.thread_id = threads.id) as replies,
        coalesce(
          (select json_extract(data, '$.content') from queue
            where queue.thread_id = threads.id order by id desc limit 1),
          (select case when json_array_length(data, '$.content') = 0
              then json_array(json_object('type', 'text', 'text', json_extract(data, '$.event.title')))
              else json_extract(data, '$.content') end
            from events where events.thread_id = threads.id
            and (type in ('input', 'sent') or json_extract(data, '$.stopReason') = 'stop')
            order by id desc limit 1)
        ) as latest,
        exists (select 1 from queue where queue.thread_id = threads.id)
          or coalesce((select type from events where events.thread_id = threads.id
            order by id desc limit 1) <> ${turnFinished}, threads.handed_off) as working,
        exists (select 1 from events where events.thread_id = threads.id
          and events.id > coalesce(threads.read_up_to, 0)
          and (type = 'sent' or json_extract(data, '$.stopReason') = 'stop')) as unread,
        exists (select 1 from asks where asks.thread_id = threads.id and answer is null) as asking
      from threads join events as parent on parent.id = threads.parent_event_id
      where parent.thread_id = ${id}
      order by threads.parent_event_id
    `,
  });

  return (yield* find(threadId)).map(({ latest, working, unread, asking, ...thread }) => ({
    ...thread,
    latest: latest === null ? null : preview(latest),
    working: working === 1,
    unread: unread === 1,
    asking: asking === 1,
  }));
});

const threadRow = Effect.fnUntraced(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({
      parentEventId: Schema.NullOr(Schema.Int),
      readUpTo: Schema.NullOr(Schema.Int),
    }),
    execute: (id) => sql`
      select parent_event_id as parentEventId, read_up_to as readUpTo from threads where id = ${id}
    `,
  });

  return yield* find(threadId);
});

export const forkOf = Effect.fnUntraced(function* (threadId: number) {
  const { parentEventId } = yield* threadRow(threadId);

  return parentEventId === null ? undefined : { threadId, parentEventId };
});

export const markRead = Effect.fn("threads.markRead")(function* (threadId: number, upTo: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* ensureExists(threadId);
  const moved = yield* sql`
    with last as (select coalesce(max(id), 0) as id from events where thread_id = ${threadId})
    update threads set read_up_to = min(${upTo}, (select id from last))
    where id = ${threadId} and coalesce(read_up_to, 0) < min(${upTo}, (select id from last))
    returning id
  `;

  if (moved.length > 0) {
    yield* threadChanged(threadId);
  }
});

const turnsPerPage = 50;

const earlierThan = Effect.fnUntraced(function* (threadId: number, [first]: ReadonlyArray<Event>) {
  return first === undefined || first.id === (yield* firstEvent(threadId)) ? null : first.id;
});

export const readThread = Effect.fn("threads.read")(function* (threadId: number, after?: number) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureExists(threadId);
      const { parentEventId, readUpTo } = yield* threadRow(threadId);
      const events =
        after === undefined
          ? yield* readTurns(threadId, {
              turns: turnsPerPage,
              ...(readUpTo === null ? {} : { reaching: readUpTo }),
            })
          : yield* readEvents(threadId, after);

      return {
        parent: parentEventId === null ? null : Option.getOrNull(yield* readEvent(parentEventId)),
        earlier: yield* earlierThan(threadId, events),
        readUpTo,
        events,
        waiting: yield* waitingInputs(threadId),
        asks: yield* openAsks(threadId),
        threads: yield* threadsOn(threadId),
      };
    }),
  );
});

export const readEarlier = Effect.fn("threads.readEarlier")(function* (
  threadId: number,
  before: number,
) {
  yield* ensureExists(threadId);
  const events = yield* readTurns(threadId, { turns: turnsPerPage, before });

  return { events, earlier: yield* earlierThan(threadId, events) };
});
