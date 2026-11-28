import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
import { readEvents } from "./events.ts";
import { findSent, recordSent } from "./idempotency-keys.ts";
import { addInput, waitingInputs } from "./inbox.ts";
import { Wakeup } from "./wakeup.ts";

export class ConversationNotFound extends Data.TaggedError("ConversationNotFound")<{
  readonly conversationId: number;
}> {}

/** A new, empty conversation. Returns its id. */
export const startConversation = Effect.fn("conversations.start")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const insert = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () => sql`insert into conversations (created_at) values (${createdAt}) returning id`,
  });

  const { id } = yield* insert(undefined);

  return id;
});

const ensureExists = Effect.fnUntraced(function* (conversationId: number) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (id) => sql`select id from conversations where id = ${id}`,
  });

  if (Option.isNone(yield* find(conversationId))) {
    return yield* new ConversationNotFound({ conversationId });
  }
});

/** The idempotency key was first used for a message to another conversation. */
export class KeyUsedElsewhere extends Data.TaggedError("KeyUsedElsewhere")<{
  /** The conversation it was used in. */
  readonly conversationId: number;
}> {}

const sentBefore = (idempotencyKey: string | undefined) =>
  idempotencyKey === undefined ? Effect.succeedNone : findSent(idempotencyKey);

const receive = Effect.fnUntraced(function* (
  conversationId: number,
  content: typeof Content.Type,
  idempotencyKey: string | undefined,
) {
  const { id, createdAt } = yield* addInput({ conversationId, data: { content } });

  if (idempotencyKey !== undefined) {
    yield* recordSent(idempotencyKey, { conversationId, id, createdAt });
  }

  return { id, createdAt };
});

/**
 * Starts a conversation with its first message, both or neither. Sent again with the same
 * idempotency key, it returns what the first returned.
 */
export const startWith = Effect.fn("conversations.startWith")(function* (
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

          const conversationId = yield* startConversation();

          return { conversationId, ...(yield* receive(conversationId, content, idempotencyKey)) };
        }),
      )
      // After the commit, so that the woken worker finds the message.
      .pipe(Effect.tap(() => wake))
  );
});

/**
 * Adds a message to the conversation's inbox, where a worker will take it. Sent again with the
 * same idempotency key, it returns what the first returned.
 */
export const sendMessage = Effect.fn("conversations.send")(function* (
  conversationId: number,
  content: typeof Content.Type,
  idempotencyKey?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* ensureExists(conversationId);
        const before = yield* sentBefore(idempotencyKey);

        if (Option.isNone(before)) {
          return yield* receive(conversationId, content, idempotencyKey);
        }
        if (before.value.conversationId !== conversationId) {
          return yield* new KeyUsedElsewhere({ conversationId: before.value.conversationId });
        }

        return { id: before.value.id, createdAt: before.value.createdAt };
      }),
    )
    .pipe(Effect.tap(() => wake));
});

/** Its events, then the inputs still waiting, as one consistent view. */
export const readConversation = Effect.fn("conversations.read")(function* (conversationId: number) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureExists(conversationId);

      return {
        events: yield* readEvents(conversationId),
        waiting: yield* waitingInputs(conversationId),
      };
    }),
  );
});
