import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { type Content, Dimensions, type Origin } from "@lumkin/api/content.ts";
import type { RepliedTo } from "@lumkin/api/events.ts";
import { Telegram, type Update } from "#connections/telegram.ts";
import { MaxUploadBytes, upload } from "#files/uploads.ts";
import { described } from "./described.ts";
import { largestForBots, smallFile, source } from "./files.ts";
import { quoteIn } from "./quotes.ts";
import {
  findThread,
  nameGroup,
  recordedAs,
  recordReceived,
  takeOverWorkspace,
  threadFor,
  unpassed,
  wasPassed,
  wasRecorded,
} from "#external/threads.ts";
import { readGroupSettings, takeOverSettings } from "#external/group-settings.ts";
import { personFor } from "#people.ts";
import { stopThread } from "#thread/stops.ts";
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
  ["venue", "a place"],
  ["location", "a location"],
  ["contact", "a contact"],
  ["poll", "a poll"],
  ["dice", "a dice roll"],
];

export const Payload = Schema.Record(Schema.String, Schema.Unknown);

const Raw = Schema.Struct({ message: Payload });

export const Saved = Schema.fromJsonString(Payload);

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
      is_bot: Schema.optionalKey(Schema.Boolean),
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

export type Written = typeof Written.Type;

export const written = Schema.decodeUnknownOption(Written);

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

export const said = (message: Readonly<Record<string, unknown>>) => {
  const caption = captionOf(message);
  const kind = Option.getOrElse(
    described(message),
    () => kinds.find(([key]) => key in message)?.[1] ?? "a message Lumkin can't read yet",
  );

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
  const largest = yield* MaxUploadBytes;
  const missing = {
    type: "file" as const,
    mediaType,
    ...(size === undefined ? {} : { size }),
    ...about,
    ...(size !== undefined && size > largest ? { overLimit: largest } : {}),
    origin,
  };
  const caption = captionOf(message);
  const file =
    !download || (size !== undefined && size > largestForBots)
      ? missing
      : yield* upload(smallFile(yield* Telegram, origin.ref), mediaType).pipe(
          Effect.map((stored) => ({ type: "file" as const, ...stored, ...about, origin })),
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

export const forwardedFrom = ({ forward_origin: origin }: Readonly<Record<string, unknown>>) =>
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

export const isLumkin = (username: string, message: Written) =>
  message.from?.username?.toLowerCase() === username.toLowerCase();

export const repliedTo = (message: Written) =>
  Option.filter(
    Option.flatMap(Option.fromUndefinedOr(message.reply_to_message), written),
    (reply) =>
      !(message.is_topic_message === true && reply.message_id === message.message_thread_id),
  );

const Elsewhere = Schema.Struct({ external_reply: Schema.Struct({ origin: Schema.Unknown }) });

const longestStart = 300;

const startOf = (text: string) => {
  const characters = Array.from(text);

  return characters.length > longestStart ? `${characters.slice(0, longestStart).join("")}…` : text;
};

const whatItRepliesTo = Effect.fn("telegram.whatItRepliesTo")(function* (
  username: string,
  externalThreadId: string,
  payload: typeof Payload.Type,
) {
  const quote = quoteIn(payload);
  const quoted = quote === undefined ? {} : { quote };
  const reply = Option.flatMap(written(payload), repliedTo);

  if (Option.isNone(reply)) {
    return Option.match(Schema.decodeUnknownOption(Elsewhere)(payload), {
      onNone: () => undefined,
      onSome: ({ external_reply: { origin } }): typeof RepliedTo.Type => ({
        from: forwardedFrom({ forward_origin: origin }) ?? "unknown",
        ...quoted,
      }),
    });
  }
  const { message_id, from } = reply.value;
  const known = Option.getOrUndefined(yield* recordedAs(externalThreadId, String(message_id)));
  const original = yield* Schema.decodeUnknownEffect(Payload)(payload.reply_to_message).pipe(
    Effect.orDie,
  );
  const text =
    typeof original.text === "string"
      ? original.text
      : "rich_message" in original
        ? known?.said
        : said(original);

  return {
    ...(known?.queueId ? { queueId: known.queueId } : {}),
    ...(known?.eventId ? { eventId: known.eventId } : {}),
    ...(isLumkin(username, reply.value) ? {} : { from: from?.first_name ?? "unknown" }),
    ...(quote !== undefined ? quoted : text ? { text: startOf(text) } : {}),
  } satisfies typeof RepliedTo.Type;
});

export const received = Effect.fn("telegram.received")(function* (
  username: string,
  update: Update,
) {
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
          repliedTo: yield* whatItRepliesTo(username, external.id, raw.message),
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
  const before =
    typeof upgradedFrom === "number"
      ? yield* findThread("telegram", String(upgradedFrom))
      : Option.none();

  if (Option.isNone(before)) {
    return yield* findThread("telegram", String(chatId));
  }
  const upgraded = yield* threadFor("telegram", String(chatId), "shared");

  yield* takeOverWorkspace(before.value.id, upgraded.id);
  yield* takeOverSettings(before.value.id, upgraded.id);

  return Option.some(upgraded);
});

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

  if (chat === undefined || Option.isNone(message) || !onlyStop(username, message.value)) {
    return false;
  }
  const external = yield* findThread("telegram", String(chat.id));

  if (Option.isNone(external)) {
    return false;
  }
  const { id: externalThreadId, threadId } = external.value;

  if (
    chat.type !== "private" &&
    !forLumkin(username, message.value) &&
    !(yield* readGroupSettings(externalThreadId))["group.ambient_mode"]
  ) {
    return false;
  }
  const externalId = String(message.value.message_id);

  if (yield* wasRecorded(externalThreadId, externalId, payload)) {
    return true;
  }
  const wasWorking = yield* stopThread(threadId);

  if (wasWorking) {
    yield* recordReceived({ externalThreadId, externalId, payload });
  }
  return wasWorking;
});

const passedBefore = 10;

type Group = { readonly id: string; readonly threadId: string };

export const passOn = Effect.fn("telegram.passOn")(function* (
  username: string,
  group: Group,
  chat: number,
  payload: typeof Payload.Type,
  arrived: { readonly update: number } | { readonly seq: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const message = written(payload);

  if (Option.isNone(message) || message.value.from === undefined) {
    return;
  }
  const { from, message_id } = message.value;
  const at = (message: number) => ({ chat, message });
  const content = yield* contentOf(payload, at(message_id));

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if ("seq" in arrived && (yield* wasPassed(group.id, String(message_id)))) {
        return;
      }
      const upTo = "seq" in arrived ? arrived.seq : undefined;
      const before = (yield* Effect.forEach(
        yield* unpassed(group.id, passedBefore, upTo),
        (saved) => Schema.decodeEffect(Saved)(saved.payload).pipe(Effect.orDie),
      )).filter((earlier) => earlier.message_id !== message_id);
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
            Effect.map(wasPassed(group.id, String(reply.message_id)), (passed) =>
              passed || message.value.reply_to_message === undefined
                ? []
                : [message.value.reply_to_message],
            ),
        },
      );

      for (const payload of [...reply, ...before]) {
        const earlier = written(payload);

        if (Option.isNone(earlier) || earlier.value.from === undefined) {
          continue;
        }
        const { message_id, from } = earlier.value;
        const { id } = yield* sendMessage(
          group.threadId,
          yield* personFor("telegram", String(from.id), from.first_name),
          yield* contentOf(payload, at(message_id), false),
          {
            ...arriving(payload),
            repliedTo: yield* whatItRepliesTo(username, group.id, payload),
          },
        );

        yield* recordReceived({
          externalThreadId: group.id,
          externalId: String(message_id),
          queueId: id,
          payload,
        });
      }
      const { id } = yield* sendMessage(
        group.threadId,
        yield* personFor("telegram", String(from.id), from.first_name),
        content,
        {
          ...("update" in arrived ? { idempotencyKey: `telegram:${arrived.update}` } : {}),
          ...arriving(payload),
          repliedTo: yield* whatItRepliesTo(username, group.id, payload),
        },
      );

      yield* recordReceived({
        externalThreadId: group.id,
        externalId: String(message_id),
        queueId: id,
        payload,
      });
    }),
  );
});

export type Overheard = {
  readonly username: string;
  readonly group: Group;
  readonly chat: number;
  readonly messageId: number;
};

const isFromPerson = ({ from }: Written) => from !== undefined && from.is_bot !== true;

const isReadable = (payload: typeof Payload.Type) =>
  "text" in payload || kinds.some(([key]) => key in payload);

export const receivedInGroup = Effect.fn("telegram.receivedInGroup")(function* (
  username: string,
  update: Update,
) {
  const { message: payload } = yield* Schema.decodeUnknownEffect(Raw)(update.raw).pipe(
    Effect.orDie,
  );

  if (update.message === undefined) {
    return Option.none<Overheard>();
  }
  const { chat, message_id } = update.message;
  const external = yield* groupThread(chat.id, payload.migrate_from_chat_id);

  if (Option.isNone(external)) {
    return Option.none<Overheard>();
  }
  const group = external.value;

  if (chat.title !== undefined) {
    yield* nameGroup(group.id, chat.title);
  }
  const message = written(payload);

  if (Option.exists(message, (message) => forLumkin(username, message))) {
    yield* passOn(username, group, chat.id, payload, { update: update.update_id });

    return Option.none<Overheard>();
  }
  yield* recordReceived({
    externalThreadId: group.id,
    externalId: String(message_id),
    payload,
  });

  return Option.exists(message, isFromPerson) && isReadable(payload)
    ? Option.some<Overheard>({ username, group, chat: chat.id, messageId: message_id })
    : Option.none<Overheard>();
});
