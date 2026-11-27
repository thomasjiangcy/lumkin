import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Claim } from "./claims.ts";
import { appendEvent, Content } from "./events.ts";

const InboxData = Schema.Struct({ content: Content });

const Input = Schema.Struct({
  id: Schema.Int,
  conversationId: Schema.Int,
  data: Schema.fromJsonString(InboxData),
  createdAt: Schema.Int,
});

const NewInput = Schema.Struct({
  conversationId: Schema.Int,
  data: Schema.fromJsonString(InboxData),
});

export const addInput = Effect.fn("inbox.add")(function* (input: typeof NewInput.Type) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: NewInput,
    Result: Input,
    execute: ({ conversationId, data }) => sql`
      insert into inbox ${sql.insert({
        conversation_id: conversationId,
        data,
        created_at: createdAt,
      })}
      returning id, conversation_id as conversationId, data, created_at as createdAt
    `,
  });

  return yield* insert(input);
});

/** Not taken yet, oldest first. */
export const waitingInputs = Effect.fn("inbox.waiting")(function* (conversationId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Input,
    execute: (id) => sql`
      select id, conversation_id as conversationId, data, created_at as createdAt
      from inbox where conversation_id = ${id} order by id
    `,
  });

  return yield* find(conversationId);
});

/** Moves every waiting input into the conversation's events, all or none. */
export const takeInputs = Effect.fn("inbox.take")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;
  const { conversationId } = claim;

  const { inputs, events } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const inputs = yield* waitingInputs(conversationId);

      const events = yield* Effect.forEach(inputs, ({ id, data, createdAt }) =>
        appendEvent(claim, {
          type: "input",
          data: { inboxId: id, receivedAt: createdAt, content: data.content },
        }),
      );

      // The transaction holds the write lock, so nothing has been added since.
      yield* sql`delete from inbox where conversation_id = ${conversationId}`;

      return { inputs, events };
    }),
  );

  // How long the oldest input waited to be taken. One that arrives during a step waits for it.
  const [oldest] = inputs;
  if (oldest !== undefined) {
    const now = yield* Clock.currentTimeMillis;
    yield* Effect.annotateCurrentSpan({
      "inbox.inputs": inputs.length,
      "inbox.wait_ms": now - oldest.createdAt,
    });
  }

  return events;
});
