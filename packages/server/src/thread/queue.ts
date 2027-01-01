import { randomUUID } from "node:crypto";

import {
  Clock,
  Data,
  Duration,
  Effect,
  Layer,
  Metric,
  Option,
  Schedule,
  Schema,
  Struct,
  Tuple,
} from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { awaitsFile, awaitsWords, Content } from "@lumkin/api/content.ts";
import {
  Answered,
  Deleted,
  Arrivals,
  NookResult,
  Reacted,
  RepliedTo,
  RunFailed,
  ScriptFailed,
  BrowserReturned,
  Said,
  Sent,
  turnFinished,
} from "@lumkin/api/events.ts";
import { ownerId } from "#people.ts";
import { openCalls } from "./calls.ts";
import type { Claim } from "./claims.ts";
import {
  appendInTransaction,
  type Event,
  eventsThisTurn,
  latestAuthor,
  type NewEvent,
  threadChanged,
} from "./events.ts";
import { findSent, recordSent } from "./idempotency-keys.ts";
import { isInput } from "./queue-kinds.ts";

const kind = <const Kind extends string, Data extends Schema.Top>(kind: Kind, data: Data) =>
  Schema.Struct({ kind: Schema.Literal(kind), data: Schema.fromJsonString(data) });

const Message = kind(
  "message",
  Schema.Struct({
    authorId: Id,
    authorName: Schema.optionalKey(Schema.String),
    forwardedFrom: Schema.optionalKey(Schema.String),
    repliedTo: Schema.optionalKey(RepliedTo),
    corrects: Schema.optionalKey(Id),
    receivedAt: Schema.optionalKey(Schema.Int),
    content: Content,
  }),
);

const Automation = kind(
  "automation",
  Schema.Struct({
    authorId: Id,
    automationId: Id,
    content: Content,
    recent: Schema.optionalKey(Schema.Array(Said)),
    arrivals: Schema.optionalKey(Arrivals),
  }),
);

const NookRequest = kind(
  "nook-request",
  Schema.Struct({ authorId: Id, content: Content, background: Schema.String }),
);

const CardAnswer = kind(
  "card-answer",
  Schema.Struct({
    answered: Answered,
    held: Schema.optionalKey(Id),
    quiet: Schema.optionalKey(Schema.Boolean),
  }),
);

const Reaction = kind(
  "reaction",
  Reacted.mapFields(Struct.assign({ quiet: Schema.optionalKey(Schema.Boolean) })),
);

const NewRow = Schema.Union([
  Message,
  Automation,
  NookRequest,
  kind("nook-result", NookResult),
  kind("script-failed", ScriptFailed),
  kind("browser-returned", BrowserReturned),
  CardAnswer,
  Reaction,
  kind("deletion", Deleted),
  kind("notice", Sent),
  kind("automation-failed", RunFailed),
]);

const waits = { id: Id, threadId: Id, createdAt: Schema.Int };
const Row = NewRow.mapMembers(Tuple.map(Schema.fieldsAssign(waits)));
const Input = Schema.Union([Message, Automation, NookRequest]).mapMembers(
  Tuple.map(Schema.fieldsAssign(waits)),
);

export type NewRow = typeof NewRow.Type;
type Row = typeof Row.Type;
type Input = typeof Input.Type;

const runsModel = (row: Row) =>
  row.kind !== "notice" &&
  row.kind !== "automation-failed" &&
  row.kind !== "deletion" &&
  !("quiet" in row.data && row.data.quiet === true);

const joinsTurn = ({ kind }: Row) =>
  kind === "message" ||
  kind === "automation" ||
  kind === "nook-request" ||
  kind === "card-answer" ||
  kind === "browser-returned";

const hasBegun = ({ type }: Event) => type === "input" || type === "model-responded";

const isIncomplete = (row: Row) =>
  "content" in row.data &&
  row.data.content.some((part) => awaitsFile(part) || awaitsWords(part)) &&
  runsModel(row);

const insertRow = Effect.fnUntraced(function* (threadId: string, row: NewRow) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const id = randomUUID();
  const insert = SqlSchema.void({
    Request: NewRow,
    execute: ({ kind, data }) => sql`
      insert into queue ${sql.insert({
        id,
        thread_id: threadId,
        kind,
        data,
        created_at: createdAt,
      })}
    `,
  });

  yield* insert(row);

  return { id, createdAt };
});

export const addToQueue = Effect.fn("queue.add")(insertRow);

export const addToQueueOnce = Effect.fn("queue.addOnce")(function* (
  key: string,
  threadId: string,
  row: NewRow,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (Option.isNone(yield* findSent(key))) {
        yield* recordSent(key, { threadId, ...(yield* insertRow(threadId, row)) });
      }
    }),
  );
});

const waitingRows = Effect.fn("queue.waiting")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Row,
    execute: (id) => sql`
      select id, thread_id as threadId, kind, data, created_at as createdAt
      from queue where thread_id = ${id} order by seq
    `,
  });

  return yield* find(threadId);
});

class UnreadableRow extends Data.TaggedError("UnreadableRow")<{
  readonly id: string;
  readonly kind: string;
}> {
  override get message() {
    return `${this.id}, a "${this.kind}" waiting in the queue, can't be read.`;
  }
}

export const checkQueue = Effect.fn("queue.check")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const decode = Schema.decodeUnknownEffect(Row);
  const rows = yield* sql<{ readonly id: string; readonly kind: string }>`
    select id, thread_id as threadId, kind, data, created_at as createdAt from queue order by seq
  `;

  for (const row of rows) {
    yield* Effect.mapError(decode(row), () => new UnreadableRow(row));
  }
});

export const waitingInputs = Effect.fn("queue.waitingInputs")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Input,
    execute: (id) => sql`
      select id, thread_id as threadId, kind, data, created_at as createdAt
      from queue where thread_id = ${id} and ${sql.literal(isInput)} order by seq
    `,
  });

  return yield* find(threadId);
});

export const keepsTurnOpen = Effect.fnUntraced(function* (threadId: string) {
  return (yield* waitingRows(threadId)).some((row) => joinsTurn(row) && runsModel(row));
});

const speaker = Effect.fnUntraced(function* (threadId: string) {
  return Option.getOrUndefined(yield* latestAuthor(threadId)) ?? (yield* ownerId());
});

export const hasWrittenAgain = Effect.fn("queue.hasWrittenAgain")(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql`
    select 1 from queue where thread_id = ${threadId} and kind = 'message'
      and data ->> 'authorId' = ${yield* speaker(threadId)} limit 1
  `;

  return found !== undefined;
});

export const deleteMessage = Effect.fn("queue.deleteMessage")(function* (
  threadId: string,
  queueId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        delete from queue where thread_id = ${threadId} and kind = 'message'
          and ${queueId} in (id, data ->> 'corrects')
      `;
      yield* insertRow(threadId, { kind: "deletion", data: { queueId } });
    }),
  );
});

const encodeContent = Schema.encodeEffect(Schema.fromJsonString(Content));

export const changeContent = Effect.fn("queue.changeContent")(function* (
  id: string,
  content: typeof Content.Type,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    update queue set data = json_set(data, '$.content', json(${yield* encodeContent(content)}))
    where id = ${id}
  `;
});

const eventFor = (row: Row, whileWorking: boolean): NewEvent => {
  switch (row.kind) {
    case "message":
      return {
        type: "input",
        data: {
          receivedAt: row.createdAt,
          ...row.data,
          queueId: row.id,
          ...(whileWorking ? { whileWorking } : {}),
        },
      };
    case "automation":
    case "nook-request":
      return {
        type: "input",
        data: { receivedAt: row.createdAt, ...row.data, queueId: row.id },
      };
    case "nook-result":
      return { type: "nook-result", data: row.data };
    case "script-failed":
      return { type: "script-failed", data: row.data };
    case "browser-returned":
      return { type: "browser-returned", data: row.data };
    case "card-answer":
      return { type: "answered", data: row.data.answered };
    case "reaction": {
      const { quiet: _, ...reacted } = row.data;

      return { type: "reacted", data: reacted };
    }
    case "deletion":
      return { type: "deleted", data: row.data };
    case "notice":
      return { type: "sent", data: row.data };
    case "automation-failed":
      return { type: "run-failed", data: row.data };
  }
};

export const recordRows = Effect.fnUntraced(function* (
  claim: Claim,
  rows: ReadonlyArray<Row>,
  whileWorking = false,
) {
  const sql = yield* SqlClient.SqlClient;

  for (const row of rows) {
    yield* appendInTransaction(claim, eventFor(row, whileWorking));
    yield* sql`delete from queue where id = ${row.id}`;
  }
});

export const takeFromQueue = Effect.fn("queue.take")(function* (
  claim: Claim,
  { completed, withModel = true }: { readonly completed: boolean; readonly withModel?: boolean },
) {
  const sql = yield* SqlClient.SqlClient;
  const { threadId } = claim;

  const { taken, ...outcome } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const rows = yield* waitingRows(threadId);
      const events = yield* eventsThisTurn(threadId);
      const last = events.at(-1);
      const betweenTurns = last === undefined || last.type === turnFinished;
      const during = openCalls(events).length > 0 ? yield* speaker(threadId) : undefined;
      const due = rows.filter((row) =>
        during === undefined
          ? betweenTurns || joinsTurn(row)
          : row.kind === "message" && row.data.authorId === during,
      );
      const forModel = withModel ? due.filter(runsModel) : [];
      const unready = forModel.findIndex(isIncomplete);
      const taken = [
        ...due.filter((row) => !runsModel(row)),
        ...(unready === -1 ? forModel : forModel.slice(0, completed ? unready : 0)),
      ];

      yield* recordRows(claim, taken, !betweenTurns && events.some(hasBegun));

      const turnIsOver = betweenTurns && taken.length > 0 && !(withModel && rows.some(runsModel));

      if (turnIsOver) {
        yield* appendInTransaction(claim, { type: turnFinished, data: { reason: "done" } });
      }

      return { taken, turnIsOver, isIncomplete: unready !== -1 };
    }),
  );

  const [oldest] = taken;
  if (oldest !== undefined) {
    yield* threadChanged(threadId);

    const now = yield* Clock.currentTimeMillis;
    yield* Effect.annotateCurrentSpan({
      "queue.kinds": taken.map(({ kind }) => kind).join(),
      "queue.rows": taken.length,
      "queue.wait_ms": now - oldest.createdAt,
    });
  }

  return outcome;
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
