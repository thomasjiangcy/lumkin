import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { type Content, Dimensions, type Origin } from "@lumkin/api/content.ts";
import type { Update } from "#connections/telegram.ts";
import { downloadTime, SourceUnavailable } from "#files/sources.ts";
import { upload } from "#files/uploads.ts";
import { source, telegramFiles } from "./files.ts";
import { findThread, recordReceived, threadFor, unpassed, wasPassed } from "#external/threads.ts";
import { personFor } from "#people.ts";
import { Stops } from "#thread/stops.ts";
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

const Payload = Schema.Record(Schema.String, Schema.Unknown);

const Raw = Schema.Struct({ message: Payload });

const Saved = Schema.fromJsonString(Payload);

const Entities = Schema.optionalKey(
  Schema.Array(Schema.Struct({ type: Schema.String, offset: Schema.Int, length: Schema.Int })),
);

const Written = Schema.Struct({
  message_id: Schema.Int,
  from: Schema.optionalKey(
    Schema.Struct({
      id: Schema.Number,
      first_name: Schema.String,
      username: Schema.optionalKey(Schema.String),
    }),
  ),
  text: Schema.optionalKey(Schema.String),
  caption: Schema.optionalKey(Schema.String),
  entities: Entities,
  caption_entities: Entities,
  is_topic_message: Schema.optionalKey(Schema.Boolean),
  message_thread_id: Schema.optionalKey(Schema.Int),
  reply_to_message: Schema.optionalKey(Payload),
});

type Written = typeof Written.Type;

const written = Schema.decodeUnknownOption(Written);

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

const Recording = Schema.Struct({
  ...Sized,
  duration: Schema.Int,
  file_name: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  mime_type: Schema.optionalKey(Schema.String),
});

const Played = Schema.Union([
  Schema.Struct({ voice: Recording }),
  Schema.Struct({ audio: Recording }),
  Schema.Struct({ video: Recording }),
  Schema.Struct({ video_note: Recording }),
]);

const played = (sent: typeof Played.Type) =>
  "voice" in sent
    ? { recording: sent.voice, usually: "audio/ogg", recorded: true }
    : "audio" in sent
      ? { recording: sent.audio, usually: "audio/mpeg", recorded: false }
      : "video" in sent
        ? { recording: sent.video, usually: "video/mp4", recorded: false }
        : { recording: sent.video_note, usually: "video/mp4", recorded: true };

type Attachment = {
  readonly fileId: string;
  readonly size: number | undefined;
  readonly mediaType: string;
  readonly about: { readonly name?: string; readonly seconds?: number; readonly recorded?: true };
};

const attachmentIn = (message: Readonly<Record<string, unknown>>): Option.Option<Attachment> =>
  Option.orElse(
    Option.map(Schema.decodeUnknownOption(Photo)(message), ({ photo }) => {
      const largest = photo.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));

      return {
        fileId: largest.file_id,
        size: largest.file_size,
        mediaType: "image/jpeg",
        about: { name: "photo.jpg" },
      };
    }),
    () =>
      Option.map(Schema.decodeUnknownOption(Document)(message), ({ document }) => ({
        fileId: document.file_id,
        size: document.file_size,
        mediaType: document.mime_type ?? "application/octet-stream",
        about: { name: document.file_name ?? "file" },
      })),
  ).pipe(
    Option.orElse(() =>
      Option.map(Schema.decodeUnknownOption(Played)(message), (sent) => {
        const { recording, usually, recorded } = played(sent);
        const name = recording.file_name ?? recording.title;

        return {
          fileId: recording.file_id,
          size: recording.file_size,
          mediaType: recording.mime_type ?? usually,
          about: {
            ...(name === undefined ? {} : { name }),
            seconds: recording.duration,
            ...(recorded ? { recorded: true as const } : {}),
          },
        };
      }),
    ),
  );

const Filmed = Schema.Union([
  Schema.Struct({ video: Dimensions }),
  Schema.Struct({ animation: Dimensions }),
  Schema.Struct({ video_note: Schema.Struct({ length: Dimensions.fields.width }) }),
]);

const shapeOf = (message: Readonly<Record<string, unknown>>) =>
  Option.match(Schema.decodeUnknownOption(Filmed)(message), {
    onNone: () => ({}),
    onSome: (sent) => ({
      dimensions:
        "video" in sent
          ? sent.video
          : "animation" in sent
            ? sent.animation
            : { width: sent.video_note.length, height: sent.video_note.length },
    }),
  });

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
  download = true,
) {
  if (typeof message.text === "string") {
    return [{ type: "text" as const, text: message.text }];
  }
  const attachment = attachmentIn(message);

  if (Option.isNone(attachment)) {
    return [{ type: "text" as const, text: said(message) }];
  }
  const { fileId, size, mediaType } = attachment.value;
  const about = { ...attachment.value.about, ...shapeOf(message) };
  const origin: Origin = { source, ref: { ...at, file: fileId } };
  const tooLarge = size !== undefined && size > largestDownload;
  const missing = {
    type: "file" as const,
    mediaType,
    ...(size === undefined ? {} : { size }),
    ...about,
    ...(tooLarge ? { overLimit: largestDownload } : {}),
    origin,
  };
  const caption = captionOf(message);
  const file =
    !download || tooLarge
      ? missing
      : yield* Effect.gen(function* () {
          const telegram = yield* telegramFiles;
          const contents = yield* telegram.fetch(origin.ref);
          const stored = yield* upload(contents, mediaType);

          return { type: "file" as const, ...stored, ...about, origin };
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

const Forwarded = Schema.Union([
  Schema.Struct({
    sender_user: Schema.Struct({
      first_name: Schema.String,
      last_name: Schema.optionalKey(Schema.String),
    }),
  }),
  Schema.Struct({ sender_user_name: Schema.String }),
  Schema.Struct({ sender_chat: Schema.Struct({ title: Schema.String }) }),
  Schema.Struct({ chat: Schema.Struct({ title: Schema.String }) }),
]);

const forwardedFrom = ({ forward_origin: origin }: Readonly<Record<string, unknown>>) =>
  origin === undefined
    ? undefined
    : Option.match(Schema.decodeUnknownOption(Forwarded)(origin), {
        onNone: () => "unknown",
        onSome: (from) =>
          "sender_user" in from
            ? [from.sender_user.first_name, from.sender_user.last_name].filter(Boolean).join(" ")
            : "sender_user_name" in from
              ? from.sender_user_name
              : "sender_chat" in from
                ? from.sender_chat.title
                : from.chat.title,
      });

const arriving = (message: Readonly<Record<string, unknown>>) => ({
  forwardedFrom: forwardedFrom(message),
  receivedAt: typeof message.date === "number" ? message.date * 1000 : undefined,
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
        {
          idempotencyKey: `telegram:${update.update_id}`,
          ...arriving(raw.message),
        },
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

const isLumkin = (username: string, message: Written) =>
  message.from?.username?.toLowerCase() === username.toLowerCase();

const tags = (username: string, message: Written) => {
  const text = message.text ?? message.caption ?? "";
  const handle = `@${username}`.toLowerCase();

  return [...(message.entities ?? []), ...(message.caption_entities ?? [])].some(
    ({ type, offset, length }) => {
      const tagged = text.slice(offset, offset + length).toLowerCase();

      return (
        (type === "mention" && tagged === handle) ||
        (type === "bot_command" && tagged.endsWith(handle))
      );
    },
  );
};

const repliedTo = (message: Written) =>
  Option.filter(
    Option.flatMap(Option.fromUndefinedOr(message.reply_to_message), written),
    (reply) =>
      !(message.is_topic_message === true && reply.message_id === message.message_thread_id),
  );

const forLumkin = (username: string, message: Written) =>
  tags(username, message) ||
  Option.exists(repliedTo(message), (reply) => isLumkin(username, reply));

const onlyStop = (username: string, { text = "" }: Written) =>
  /^[\s,:]*stop[\s.!]*$/.test(text.toLowerCase().replace(`@${username}`.toLowerCase(), ""));

export const stopped = Effect.fn("telegram.stopped")(function* (username: string, update: Update) {
  const { message: payload } = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(
    Effect.orDie,
  );
  const message = written(payload);
  const chat = update.message?.chat;

  if (
    chat === undefined ||
    Option.isNone(message) ||
    !onlyStop(username, message.value) ||
    (chat.type !== "private" && !forLumkin(username, message.value))
  ) {
    return false;
  }
  const external = yield* findThread("telegram", String(chat.id));

  if (Option.isNone(external)) {
    return false;
  }
  const { stop } = yield* Stops;
  const wasWorking = yield* stop(external.value.threadId);

  if (wasWorking) {
    yield* recordReceived({
      externalThreadId: external.value.id,
      externalId: String(message.value.message_id),
      payload,
    });
  }
  return wasWorking;
});

const passedBefore = 10;

export const receivedInGroup = Effect.fn("telegram.receivedInGroup")(function* (
  username: string,
  update: Update,
) {
  const sql = yield* SqlClient.SqlClient;
  const { message: payload } = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(
    Effect.orDie,
  );

  if (update.message === undefined) {
    return;
  }
  const { chat, message_id } = update.message;
  const external = yield* groupThread(chat.id, payload.migrate_from_chat_id);

  if (Option.isNone(external)) {
    return;
  }
  const { id: externalThreadId, threadId } = external.value;
  const record = (queueId?: string) =>
    recordReceived({
      externalThreadId,
      externalId: String(message_id),
      payload,
      ...(queueId === undefined ? {} : { queueId }),
    });
  const message = written(payload);

  if (
    Option.isNone(message) ||
    message.value.from === undefined ||
    !forLumkin(username, message.value)
  ) {
    return yield* record();
  }
  const at = (message: number) => ({ chat: chat.id, message });
  const content = yield* contentOf(payload, at(message_id));
  const before = yield* Effect.forEach(yield* unpassed(externalThreadId, passedBefore), (saved) =>
    Schema.decodeEffect(Saved)(saved.payload).pipe(Effect.orDie),
  );
  const reply = yield* Option.match(
    Option.filter(
      repliedTo(message.value),
      (reply) =>
        !isLumkin(username, reply) &&
        !before.some((payload) => payload.message_id === reply.message_id),
    ),
    {
      onNone: () => Effect.succeed([]),
      onSome: (reply) =>
        Effect.map(wasPassed(externalThreadId, String(reply.message_id)), (passed) =>
          passed || message.value.reply_to_message === undefined
            ? []
            : [message.value.reply_to_message],
        ),
    },
  );
  const from = message.value.from;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const payload of [...reply, ...before]) {
        const earlier = written(payload);

        if (Option.isNone(earlier) || earlier.value.from === undefined) {
          continue;
        }
        const { message_id, from } = earlier.value;
        const { id } = yield* sendMessage(
          threadId,
          yield* personFor("telegram", String(from.id), from.first_name),
          yield* contentOf(payload, at(message_id), false),
          arriving(payload),
        );

        yield* recordReceived({
          externalThreadId,
          externalId: String(message_id),
          queueId: id,
          payload,
        });
      }
      const { id } = yield* sendMessage(
        threadId,
        yield* personFor("telegram", String(from.id), from.first_name),
        content,
        {
          idempotencyKey: `telegram:${update.update_id}`,
          ...arriving(payload),
        },
      );

      yield* record(id);
    }),
  );
});
