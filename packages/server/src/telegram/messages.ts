import { Context, Duration, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import type { Content } from "@lumkin/api/content.ts";
import { Telegram, TelegramUnavailable, type Update } from "#connections/telegram.ts";
import { upload } from "#files/uploads.ts";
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

const largestDownload = 20 * 1024 ** 2;

export const DownloadTime = Context.Reference<Duration.Duration>("lumkin/TelegramDownloadTime", {
  defaultValue: () => Duration.minutes(2),
});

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
  readonly label: string;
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
        label: "a photo",
      };
    }),
    () =>
      Option.map(Schema.decodeUnknownOption(Document)(message), ({ document }) => ({
        fileId: document.file_id,
        size: document.file_size,
        mediaType: document.mime_type ?? "application/octet-stream",
        name: document.file_name ?? "file",
        label: document.file_name ?? "a file",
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

const download = Effect.fn("telegram.download")(function* (attachment: Attachment) {
  const telegram = yield* Telegram;
  const bot = yield* Effect.orDie(telegram.bot);

  if (Option.isNone(bot)) {
    return Option.none();
  }
  const contents = yield* telegram.file(bot.value.token, attachment.fileId);
  const { hash, mediaType, size } = yield* upload(contents, attachment.mediaType);

  return Option.some({ type: "file" as const, hash, mediaType, size, name: attachment.name });
});

const contentOf = Effect.fn("telegram.content")(function* (
  message: Readonly<Record<string, unknown>>,
) {
  if (typeof message.text === "string") {
    return [{ type: "text" as const, text: message.text }];
  }
  const attachment = attachmentIn(message);

  if (Option.isNone(attachment)) {
    return [{ type: "text" as const, text: said(message) }];
  }
  const { size, label } = attachment.value;

  if (size !== undefined && size > largestDownload) {
    const why = "too big to download, as Telegram gives bots files up to 20 MB";

    return [{ type: "text" as const, text: said(message, `${label}, ${why}`) }];
  }
  const file = yield* download(attachment.value).pipe(
    Effect.timeoutOrElse({
      duration: yield* DownloadTime,
      orElse: () => Effect.fail(new TelegramUnavailable({})),
    }),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("Couldn't download a file from Telegram", error._tag),
        Option.none(),
      ),
    ),
  );

  if (Option.isNone(file)) {
    return [
      { type: "text" as const, text: said(message, `${label}, which Lumkin couldn't download`) },
    ];
  }
  const caption = captionOf(message);

  return [
    ...(caption === "" ? [] : [{ type: "text" as const, text: caption }]),
    file.value,
  ] satisfies Content;
});

export const received = Effect.fn("telegram.received")(function* (update: Update) {
  const sql = yield* SqlClient.SqlClient;
  const raw = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(Effect.orDie);
  const chat = update.message?.chat;
  const messageId = update.message?.message_id;

  if (chat === undefined || messageId === undefined) {
    return;
  }
  const content = yield* contentOf(raw.message);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const external = yield* threadFor("telegram", String(chat.id), "private");
      const { id } = yield* sendMessage(
        external.threadId,
        yield* ownerId(),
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
