import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import type { Update } from "#connections/telegram.ts";
import { recordReceived, threadFor } from "#external/threads.ts";
import { ownerId } from "#people.ts";
import { sendMessage } from "#thread/threads.ts";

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

export const received = Effect.fn("telegram.received")(function* (update: Update) {
  const sql = yield* SqlClient.SqlClient;
  const raw = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(Effect.orDie);
  const chat = update.message?.chat;
  const messageId = update.message?.message_id;

  if (chat === undefined || messageId === undefined) {
    return;
  }

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const external = yield* threadFor("telegram", String(chat.id), "private");
      const { id } = yield* sendMessage(
        external.threadId,
        yield* ownerId(),
        [{ type: "text", text: said(raw.message) }],
        `telegram:${update.update_id}`,
      );

      yield* recordReceived({
        externalThreadId: external.id,
        externalId: String(messageId),
        queueId: id,
        payload: raw.message,
      });
    }),
  );
});
