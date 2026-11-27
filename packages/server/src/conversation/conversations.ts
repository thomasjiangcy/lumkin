import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { type Content, readEvents } from "./events.ts";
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

/** Starts a conversation with its first message, both or neither. */
export const startWith = Effect.fn("conversations.startWith")(function* (
  content: typeof Content.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* (
    sql
      .withTransaction(
        Effect.gen(function* () {
          const conversationId = yield* startConversation();
          const input = yield* addInput({ conversationId, data: { content } });

          return { conversationId, id: input.id, createdAt: input.createdAt };
        }),
      )
      // After the commit, so that the woken worker finds the message.
      .pipe(Effect.tap(() => wake))
  );
});

/** Adds a message to the conversation's inbox, where a worker will take it. */
export const sendMessage = Effect.fn("conversations.send")(function* (
  conversationId: number,
  content: typeof Content.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* ensureExists(conversationId);
        const input = yield* addInput({ conversationId, data: { content } });

        return { id: input.id, createdAt: input.createdAt };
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
