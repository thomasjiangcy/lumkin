import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import type { Update } from "#connections/telegram.ts";
import { ownerId } from "#people.ts";
import { sendMessage, startThread } from "#thread/threads.ts";

const kinds: ReadonlyArray<readonly [string, string]> = [
  ["photo", "a photo"],
  ["video", "a video"],
  ["video_note", "a video message"],
  ["voice", "a voice message"],
  ["audio", "an audio file"],
  ["animation", "a GIF"],
  ["document", "a file"],
  ["sticker", "a sticker"],
  ["location", "a location"],
  ["venue", "a place"],
  ["contact", "a contact"],
  ["poll", "a poll"],
  ["dice", "a dice roll"],
];

const Raw = Schema.Struct({
  message: Schema.Record(Schema.String, Schema.Unknown),
});

const said = (message: Readonly<Record<string, unknown>>) => {
  if (typeof message.text === "string") {
    return message.text;
  }
  const kind = kinds.find(([key]) => key in message)?.[1] ?? "a message Lumkin can't read yet";
  const caption = typeof message.caption === "string" ? ` ${message.caption}` : "";

  return `[sent ${kind}]${caption}`;
};

const threadFor = Effect.fnUntraced(function* (provider: string, externalId: string) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ id: Schema.Int, threadId: Schema.Int }),
    execute: (id) => sql`
      select id, thread_id as threadId from external_threads
      where provider = ${provider} and external_id = ${id}
    `,
  });
  const found = yield* find(externalId);

  if (Option.isSome(found)) {
    return found.value;
  }
  const insert = SqlSchema.findOne({
    Request: Schema.Int,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: (threadId) => sql`
      insert into external_threads ${sql.insert({
        provider,
        external_id: externalId,
        audience: "private",
        thread_id: threadId,
        created_at: createdAt,
      })} returning id
    `,
  });
  const threadId = yield* startThread();
  const { id } = yield* insert(threadId);

  return { id, threadId };
});

export const received = Effect.fn("telegram.received")(function* (update: Update) {
  const sql = yield* SqlClient.SqlClient;
  const createdAt = yield* Clock.currentTimeMillis;
  const raw = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(Effect.orDie);
  const chat = update.message?.chat;
  const messageId = update.message?.message_id;

  if (chat === undefined || messageId === undefined) {
    return;
  }

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const external = yield* threadFor("telegram", String(chat.id));
      const { id } = yield* sendMessage(
        external.threadId,
        yield* ownerId(),
        [{ type: "text", text: said(raw.message) }],
        `telegram:${update.update_id}`,
      );

      yield* sql`
        insert into external_messages ${sql.insert({
          external_thread_id: external.id,
          external_id: String(messageId),
          direction: "in",
          queue_id: id,
          payload: JSON.stringify(raw.message),
          created_at: createdAt,
        })} on conflict (external_thread_id, external_id) do nothing
      `;
    }),
  );
});
