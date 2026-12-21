import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import type { Content, Origin } from "@lumkin/api/content.ts";
import type { Update } from "#connections/telegram.ts";
import { downloadTime, SourceUnavailable } from "#files/sources.ts";
import { upload } from "#files/uploads.ts";
import { source, telegramFiles } from "./files.ts";
import { findThread, recordReceived, threadFor } from "#external/threads.ts";
import { personFor } from "#people.ts";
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

const largestDownload = 20 * 1024 ** 2;

const Sized = {
  file_id: Schema.String,
  file_size: Schema.optionalKey(Schema.Finite),
};

const Photo = Schema.Struct({
  photo: Schema.NonEmptyArray(
    Schema.Struct({ ...Sized, width: Schema.Finite, height: Schema.Finite }),
  ),
});

const Document = Schema.Struct({
  document: Schema.Struct({
    ...Sized,
    file_name: Schema.optionalKey(Schema.String),
    mime_type: Schema.optionalKey(Schema.String),
  }),
});

type Attachment = {
  readonly fileId: string;
  readonly size: number | undefined;
  readonly mediaType: string;
  readonly name: string;
};

const attachmentIn = (message: Readonly<Record<string, unknown>>): Option.Option<Attachment> =>
  Option.orElse(
    Option.map(Schema.decodeUnknownOption(Photo)(message), ({ photo }) => {
      const largest = photo.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));

      return {
        fileId: largest.file_id,
        size: largest.file_size,
        mediaType: "image/jpeg",
        name: "photo.jpg",
      };
    }),
    () =>
      Option.map(Schema.decodeUnknownOption(Document)(message), ({ document }) => ({
        fileId: document.file_id,
        size: document.file_size,
        mediaType: document.mime_type ?? "application/octet-stream",
        name: document.file_name ?? "file",
      })),
  );

const captionOf = (message: Readonly<Record<string, unknown>>) =>
  typeof message.caption === "string" ? message.caption : "";

const said = (
  message: Readonly<Record<string, unknown>>,
  kind = kinds.find(([key]) => key in message)?.[1] ?? "a message Lumkin can't read yet",
) => {
  const caption = captionOf(message);

  return `[sent ${kind}]${caption === "" ? "" : ` ${caption}`}`;
};

const contentOf = Effect.fn("telegram.content")(function* (
  message: Readonly<Record<string, unknown>>,
  at: { readonly chat: number; readonly message: number },
) {
  if (typeof message.text === "string") {
    return [{ type: "text" as const, text: message.text }];
  }
  const attachment = attachmentIn(message);

  if (Option.isNone(attachment)) {
    return [{ type: "text" as const, text: said(message) }];
  }
  const { fileId, size, mediaType, name } = attachment.value;
  const origin: Origin = { source, ref: { ...at, file: fileId } };
  const missing = {
    type: "file" as const,
    mediaType,
    ...(size === undefined ? {} : { size }),
    name,
    origin,
  };
  const caption = captionOf(message);
  const file =
    size !== undefined && size > largestDownload
      ? missing
      : yield* Effect.gen(function* () {
          const telegram = yield* telegramFiles;
          const contents = yield* telegram.fetch(origin.ref);
          const stored = yield* upload(contents, mediaType);

          return { type: "file" as const, ...stored, name, origin };
        }).pipe(
          Effect.timeoutOrElse({
            duration: downloadTime,
            orElse: () => Effect.fail(new SourceUnavailable()),
          }),
          Effect.catch((error) =>
            Effect.as(
              Effect.logWarning("Couldn't download a file from Telegram", error._tag),
              missing,
            ),
          ),
        );

  return [
    ...(caption === "" ? [] : [{ type: "text" as const, text: caption }]),
    file,
  ] satisfies Content;
});

export const received = Effect.fn("telegram.received")(function* (update: Update) {
  const sql = yield* SqlClient.SqlClient;
  const raw = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(Effect.orDie);
  const chat = update.message?.chat;
  const messageId = update.message?.message_id;
  const from = update.message?.from;

  if (chat === undefined || messageId === undefined || from === undefined) {
    return;
  }
  const content = yield* contentOf(raw.message, { chat: chat.id, message: messageId });

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const external = yield* threadFor("telegram", String(chat.id), "private");
      const { id } = yield* sendMessage(
        external.threadId,
        yield* personFor("telegram", String(from.id), from.first_name),
        content,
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

const groupThread = Effect.fn("telegram.groupThread")(function* (
  chatId: number,
  upgradedFrom: unknown,
) {
  const found = yield* findThread("telegram", String(chatId));

  if (Option.isSome(found) || typeof upgradedFrom !== "number") {
    return found;
  }
  const before = yield* findThread("telegram", String(upgradedFrom));

  return Option.isSome(before)
    ? Option.some(yield* threadFor("telegram", String(chatId), "shared"))
    : before;
});

export const receivedInGroup = Effect.fn("telegram.receivedInGroup")(function* (update: Update) {
  const { message: payload } = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(
    Effect.orDie,
  );

  if (update.message === undefined) {
    return;
  }
  const { chat, message_id } = update.message;
  const external = yield* groupThread(chat.id, payload.migrate_from_chat_id);

  if (Option.isSome(external)) {
    yield* recordReceived({
      externalThreadId: external.value.id,
      externalId: String(message_id),
      payload,
    });
  }
});
