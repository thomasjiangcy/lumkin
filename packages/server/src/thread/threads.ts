import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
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
  content: typeof Content.Type,
  idempotencyKey: string | undefined,
) {
  const { id, createdAt } = yield* addInput({ threadId, data: { content } });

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
            return yield* receive(threadId, content, idempotencyKey);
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

/**
 * Its events, then the inputs still waiting and what it's asking the owner to connect, as one
 * consistent view. With `after`, only the events after the one with that id, and still every
 * waiting input and open ask.
 */
export const readThread = Effect.fn("threads.read")(function* (threadId: number, after?: number) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureExists(threadId);

      return {
        events: yield* readEvents(threadId, after),
        waiting: yield* waitingInputs(threadId),
        asks: yield* openAsks(threadId),
      };
    }),
  );
});
