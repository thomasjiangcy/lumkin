import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { answerAsks, openAsks } from "./asks.ts";
import { Event, readEvents, threadChanged } from "./events.ts";
import { findSent, recordSent } from "./idempotency-keys.ts";
import { addInput, waitingInputs } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";

export class ThreadNotFound extends Data.TaggedError("ThreadNotFound")<{
  readonly threadId: number;
}> {}

/** A new, empty thread. Returns its id. */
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

/** The event isn't a message in main: the owner's, or Lumkin's reply. Or there is no such event. */
export class NotAMessage extends Data.TaggedError("NotAMessage")<{
  readonly eventId: number;
}> {}

const isMessage = (event: Event) =>
  event.type === "input" ||
  (event.type === "model-responded" && event.data.content.some((part) => part.type === "text"));

/**
 * The thread on a message in main, started if it has none. Returns its id, the same one each time
 * for the same message.
 */
export const startThreadOn = Effect.fn("threads.startOn")(function* (parentEventId: number) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const existing = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (id) => sql`select id from threads where parent_event_id = ${id}`,
  });
  const parent = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Event,
    execute: (id) => sql`
      select id, thread_id as threadId, type, data, created_at as createdAt from events
      where id = ${id} and thread_id = (select id from threads where main = 1)
    `,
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
      const event = yield* parent(parentEventId);
      if (Option.isNone(event) || !isMessage(event.value)) {
        return yield* new NotAMessage({ eventId: parentEventId });
      }

      return (yield* insert(parentEventId)).id;
    }),
  );
});

/** Why a message can't be handed to a thread, as the model is told. */
export class CantHandOff extends Data.TaggedError("CantHandOff")<{ readonly why: string }> {}

/**
 * Hands the owner's message to a thread of its own, which answers it in place of main. Only from
 * main, and only a message the turn in main is answering. The thread reads main up to the message,
 * and starts at once. Handed again, it gives the same thread.
 */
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

  // After the commit, so the woken worker finds it, and main's list shows it.
  yield* wake;
  yield* threadChanged(main);

  return id;
});

/** The id of the main thread, which always exists. */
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

/** The idempotency key was first used for a message to another thread. */
export class KeyUsedElsewhere extends Data.TaggedError("KeyUsedElsewhere")<{
  /** The thread it was used in. */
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
  const { id, createdAt } = yield* addInput({ threadId, data: { authorId, content } });

  if (idempotencyKey !== undefined) {
    yield* recordSent(idempotencyKey, { threadId, id, createdAt });
  }

  return { id, createdAt };
});

/**
 * Adds a message to the thread's queue, where a worker will take it. Sent again with the
 * same idempotency key, it returns what the first returned.
 */
export const sendMessage = Effect.fn("threads.send")(function* (
  threadId: number,
  authorId: number,
  content: typeof Content.Type,
  idempotencyKey?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* (
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* ensureExists(threadId);
          const before = yield* sentBefore(idempotencyKey);

          if (Option.isNone(before)) {
            // Writing again is going on without what was asked for.
            yield* answerAsks(threadId, "declined");
            return yield* receive(threadId, authorId, content, idempotencyKey);
          }
          if (before.value.threadId !== threadId) {
            return yield* new KeyUsedElsewhere({ threadId: before.value.threadId });
          }

          return { id: before.value.id, createdAt: before.value.createdAt };
        }),
      )
      // After the commit, so that the woken worker, and whoever is listening, finds the message.
      .pipe(Effect.tap(() => Effect.andThen(wake, threadChanged(threadId))))
  );
});

// What a preview reads of a message or a reply: its text, else the names of its files.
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

/**
 * The threads on messages in this one, in the order of their messages: how many replies each has,
 * counting messages still waiting, the latest, whether Lumkin is busy in it, and whether it has
 * answered since the owner last read it.
 */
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
        -- A reply is the owner's message, or Lumkin's answer: the response that ends its turn.
        (select count(*) from events where events.thread_id = threads.id
          and (type = 'input' or json_extract(data, '$.stopReason') = 'stop'))
          + (select count(*) from queue where queue.thread_id = threads.id) as replies,
        coalesce(
          (select json_extract(data, '$.content') from queue
            where queue.thread_id = threads.id order by id desc limit 1),
          (select json_extract(data, '$.content') from events
            where events.thread_id = threads.id
            and (type = 'input' or json_extract(data, '$.stopReason') = 'stop')
            order by id desc limit 1)
        ) as latest,
        exists (select 1 from queue where queue.thread_id = threads.id)
          or coalesce((select type from events where events.thread_id = threads.id
            order by id desc limit 1) <> ${turnFinished}, threads.handed_off) as working,
        exists (select 1 from events where events.thread_id = threads.id
          and events.id > coalesce(threads.read_up_to, 0)
          and json_extract(data, '$.stopReason') = 'stop') as unread,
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

/** Where the thread forks from main, or nothing for main. */
export const forkOf = Effect.fnUntraced(function* (threadId: number) {
  const { parentEventId } = yield* threadRow(threadId);

  return parentEventId === null ? undefined : { threadId, parentEventId };
});

/**
 * The owner has seen the thread up to the event with the id `upTo`. Only ever further on, and no
 * further than its last event, so a reader behind another can't take it back.
 */
export const markRead = Effect.fn("threads.markRead")(function* (threadId: number, upTo: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* ensureExists(threadId);
  const moved = yield* sql`
    with last as (select coalesce(max(id), 0) as id from events where thread_id = ${threadId})
    update threads set read_up_to = min(${upTo}, (select id from last))
    where id = ${threadId} and coalesce(read_up_to, 0) < min(${upTo}, (select id from last))
    returning id
  `;

  // Whoever lists the thread shows it read.
  if (moved.length > 0) {
    yield* threadChanged(threadId);
  }
});

/**
 * The message it's on, how far the owner has read it, its events, then the inputs still waiting,
 * what it's asking the owner to connect, and the threads on its messages, as one consistent view. With `after`, only the events
 * after the one with that id, and still every waiting input, open ask and thread.
 */
export const readThread = Effect.fn("threads.read")(function* (threadId: number, after?: number) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureExists(threadId);

      return {
        ...(yield* threadRow(threadId)),
        events: yield* readEvents(threadId, after),
        waiting: yield* waitingInputs(threadId),
        asks: yield* openAsks(threadId),
        threads: yield* threadsOn(threadId),
      };
    }),
  );
});
