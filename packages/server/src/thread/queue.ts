import { Clock, Duration, Effect, Layer, Metric, Option, Schedule, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Content } from "@lumkin/api/content.ts";
import type { Claim } from "./claims.ts";
import { appendInTransaction, threadChanged } from "./events.ts";

const QueueData = Schema.Struct({ authorId: Schema.Int, content: Content });

const Input = Schema.Struct({
  id: Schema.Int,
  threadId: Schema.Int,
  data: Schema.fromJsonString(QueueData),
  createdAt: Schema.Int,
});

const NewInput = Schema.Struct({
  threadId: Schema.Int,
  data: Schema.fromJsonString(QueueData),
});

export const addInput = Effect.fn("queue.add")(function* (input: typeof NewInput.Type) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: NewInput,
    Result: Input,
    execute: ({ threadId, data }) => sql`
      insert into queue ${sql.insert({
        thread_id: threadId,
        data,
        created_at: createdAt,
      })}
      returning id, thread_id as threadId, data, created_at as createdAt
    `,
  });

  return yield* insert(input);
});

/** Not taken yet, oldest first. */
export const waitingInputs = Effect.fn("queue.waiting")(function* (threadId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Input,
    execute: (id) => sql`
      select id, thread_id as threadId, data, created_at as createdAt
      from queue where thread_id = ${id} order by id
    `,
  });

  return yield* find(threadId);
});

/** Moves every waiting input into the thread's events, all or none. */
export const takeInputs = Effect.fn("queue.take")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;
  const { threadId } = claim;

  const { inputs, events } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const inputs = yield* waitingInputs(threadId);

      const events = yield* Effect.forEach(inputs, ({ id, data, createdAt }) =>
        appendInTransaction(claim, {
          type: "input",
          data: {
            queueId: id,
            authorId: data.authorId,
            receivedAt: createdAt,
            content: data.content,
          },
        }),
      );

      // The transaction holds the write lock, so nothing has been added since.
      yield* sql`delete from queue where thread_id = ${threadId}`;

      return { inputs, events };
    }),
  );

  // How long the oldest input waited to be taken. One that arrives during a step waits for it.
  const [oldest] = inputs;
  if (oldest !== undefined) {
    yield* threadChanged(threadId);

    const now = yield* Clock.currentTimeMillis;
    yield* Effect.annotateCurrentSpan({
      "queue.inputs": inputs.length,
      "queue.wait_ms": now - oldest.createdAt,
    });
  }

  return events;
});

/**
 * How long the oldest input not yet taken has waited, in milliseconds, or 0 when none is waiting.
 * It keeps rising when no worker takes inputs, whether they are stuck, busy or not running. An
 * input sent during a step also waits for that step to finish.
 */
export const oldestWait = Metric.gauge("lumkin.queue.oldest_wait_ms");

const measureOldestWait = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ createdAt: Schema.Int }),
    execute: () => sql`select created_at as createdAt from queue order by id limit 1`,
  });
  const oldest = yield* find(undefined);
  const now = yield* Clock.currentTimeMillis;

  yield* Metric.update(
    oldestWait,
    Option.match(oldest, { onNone: () => 0, onSome: ({ createdAt }) => now - createdAt }),
  );
});

/**
 * Measures `oldestWait` every 5 seconds, apart from the workers. Sentry reads it every 10. Each
 * look is a query, so it isn't traced.
 */
export const WatchQueue = Layer.effectDiscard(
  measureOldestWait().pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not measure the queue", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(5))),
    Effect.withTracerEnabled(false),
    Effect.forkScoped,
  ),
);
