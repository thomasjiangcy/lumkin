import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
import { readEvents } from "./events.ts";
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
 * Starts a thread with its first message, both or neither. Sent again with the same
 * idempotency key, it returns what the first returned.
 */
export const startWith = Effect.fn("threads.startWith")(function* (
  content: typeof Content.Type,
  idempotencyKey?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* (
    sql
      .withTransaction(
        Effect.gen(function* () {
          const before = yield* sentBefore(idempotencyKey);

          if (Option.isSome(before)) {
            return before.value;
          }

          const threadId = yield* startThread();

          return { threadId, ...(yield* receive(threadId, content, idempotencyKey)) };
        }),
      )
      // After the commit, so that the woken worker finds the message.
      .pipe(Effect.tap(() => wake))
  );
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

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* ensureExists(threadId);
        const before = yield* sentBefore(idempotencyKey);

        if (Option.isNone(before)) {
          return yield* receive(threadId, content, idempotencyKey);
        }
        if (before.value.threadId !== threadId) {
          return yield* new KeyUsedElsewhere({ threadId: before.value.threadId });
        }

        return { id: before.value.id, createdAt: before.value.createdAt };
      }),
    )
    .pipe(Effect.tap(() => wake));
});

/** Its events, then the inputs still waiting, as one consistent view. */
export const readThread = Effect.fn("threads.read")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureExists(threadId);

      return {
        events: yield* readEvents(threadId),
        waiting: yield* waitingInputs(threadId),
      };
    }),
  );
});
