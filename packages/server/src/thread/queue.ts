import { randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Layer, Metric, Option, Schedule, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { awaitsWords, Content } from "@lumkin/api/content.ts";
import { Arrivals, RepliedTo, Said } from "@lumkin/api/events.ts";
import type { Claim } from "./claims.ts";
import { appendInTransaction, threadChanged } from "./events.ts";

const QueueData = Schema.Struct({
  authorId: Id,
  authorName: Schema.optionalKey(Schema.String),
  forwardedFrom: Schema.optionalKey(Schema.String),
  repliedTo: Schema.optionalKey(RepliedTo),
  corrects: Schema.optionalKey(Id),
  automationId: Schema.optionalKey(Id),
  receivedAt: Schema.optionalKey(Schema.Int),
  content: Content,
  recent: Schema.optionalKey(Schema.Array(Said)),
  arrivals: Schema.optionalKey(Arrivals),
  background: Schema.optionalKey(Schema.String),
});

const Input = Schema.Struct({
  id: Id,
  threadId: Id,
  data: Schema.fromJsonString(QueueData),
  createdAt: Schema.Int,
});

const NewInput = Schema.Struct({
  threadId: Id,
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
        id: randomUUID(),
        thread_id: threadId,
        data,
        created_at: createdAt,
      })}
      returning id, thread_id as threadId, data, created_at as createdAt
    `,
  });

  return yield* insert(input);
});

export const waitingInputs = Effect.fn("queue.waiting")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Input,
    execute: (id) => sql`
      select id, thread_id as threadId, data, created_at as createdAt
      from queue where thread_id = ${id} order by seq
    `,
  });

  return yield* find(threadId);
});

export const changeInput = Effect.fn("queue.change")(function* (
  id: string,
  data: typeof QueueData.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const encoded = yield* Schema.encodeEffect(Schema.fromJsonString(QueueData))(data);

  yield* sql`update queue set data = ${encoded} where id = ${id}`;
});

export const recordInputs = Effect.fnUntraced(function* (
  claim: Claim,
  inputs: ReadonlyArray<typeof Input.Type>,
) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* Effect.forEach(inputs, ({ id, data, createdAt }) =>
    appendInTransaction(claim, {
      type: "input",
      data: { receivedAt: createdAt, ...data, queueId: id },
    }),
  );

  yield* Effect.forEach(inputs, ({ id }) => sql`delete from queue where id = ${id}`);

  return events;
});

export const takeInputs = Effect.fn("queue.take")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;
  const { threadId } = claim;

  const { inputs, events } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const waiting = yield* waitingInputs(threadId);
      const unready = waiting.findIndex(({ data }) => data.content.some(awaitsWords));
      const inputs = unready === -1 ? waiting : waiting.slice(0, unready);

      return { inputs, events: yield* recordInputs(claim, inputs) };
    }),
  );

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

export const oldestWait = Metric.gauge("lumkin.queue.oldest_wait_ms");

const measureOldestWait = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: Schema.Struct({ createdAt: Schema.Int }),
    execute: () => sql`select created_at as createdAt from queue order by seq limit 1`,
  });
  const oldest = yield* find(undefined);
  const now = yield* Clock.currentTimeMillis;

  yield* Metric.update(
    oldestWait,
    Option.match(oldest, { onNone: () => 0, onSome: ({ createdAt }) => now - createdAt }),
  );
});

export const WatchQueue = Layer.effectDiscard(
  measureOldestWait().pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not measure the queue", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(5))),
    Effect.withTracerEnabled(false),
    Effect.forkScoped,
  ),
);
