import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";
import { SqlClient } from "effect/sql";
import type { Prompt } from "effect/ai";

import { Content } from "@lumkin/api/content.ts";
import { RepliedTo } from "@lumkin/api/events.ts";
import { Telegram, type Update } from "#telegram/telegram.ts";
import * as LocalFiles from "#files/local.ts";
import { loadFiles } from "#thread/attachments.ts";
import type { Event } from "#thread/events.ts";
import { buildPrompt } from "#thread/prompt.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { inNewDataDirectory, owner, serverDatabase, side } from "./new-database.ts";
import { received } from "./connections/telegram-arrivals.ts";
import { completeWaiting } from "#thread/incomplete.ts";
import { givingUpOnStalls, type Hosted, startTelegramApi } from "./connections/telegram-api.ts";

const bot = { token: Redacted.make("123:fake"), username: "lumkin_home_bot" };

const bytes = (text: string) => new TextEncoder().encode(text);

const photo = (id: string, size: number) => ({
  photo: [
    { file_id: `${id}-small`, file_unique_id: `${id}-s`, width: 90, height: 67, file_size: 1430 },
    {
      file_id: `${id}-medium`,
      file_unique_id: `${id}-m`,
      width: 320,
      height: 240,
      file_size: 22050,
    },
    { file_id: id, file_unique_id: `${id}-l`, width: 1280, height: 960, file_size: size },
  ],
});

const document = (id: string, name: string, mimeType: string | undefined, size: number) => ({
  document: {
    file_id: id,
    file_unique_id: `${id}-u`,
    file_name: name,
    ...(mimeType === undefined ? {} : { mime_type: mimeType }),
    file_size: size,
  },
});

const csv = [
  "date,amount,payee",
  ...Array.from(
    { length: 1499 },
    (_, row) => `2026-11-${String((row % 28) + 1).padStart(2, "0")},-${(row % 97) + 3}.50,Grocer`,
  ),
].join("\n");

const elf = new Uint8Array([
  0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x00, 0x3e, 0x00,
]);

const hosted: Readonly<Record<string, Hosted>> = {
  "photo-1": { path: "photos/file_1.jpg", bytes: bytes("a photo of the lake") },
  "photo-2": { path: "photos/file_2.jpg", bytes: bytes("a photo of the ryokan") },
  "photo-3": { path: "photos/file_3.jpg", bytes: bytes("a photo of the bath") },
  lease: { path: "documents/file_4.pdf", bytes: bytes("%PDF-1.4 the lease, clause 7") },
  notes: { path: "documents/file_5.txt", bytes: bytes("Pack the tent.\nBuy gas.") },
  transactions: { path: "documents/file_6.csv", bytes: bytes(csv) },
  screenshot: { path: "documents/file_7.png", bytes: new Uint8Array(8_493_056) },
  export: { path: "documents/file_8.bin", bytes: elf },
  gif: { path: "animations/file_9.mp4", bytes: bytes("a looping clip") },
  photos: { path: "documents/file_10.zip", bytes: bytes("PK the first part"), stalls: true },
};

const scenarios: ReadonlyArray<{
  readonly id: string;
  readonly messages: ReadonlyArray<Record<string, unknown>>;
}> = [
  { id: "text", messages: [{ text: "what's on tomorrow?" }] },
  { id: "photo-caption", messages: [{ caption: "Look at this", ...photo("photo-1", 184233) }] },
  { id: "photo", messages: [photo("photo-2", 201544)] },
  {
    id: "pdf",
    messages: [
      {
        caption: "Can you check clause 7?",
        ...document("lease", "lease.pdf", "application/pdf", 28),
      },
    ],
  },
  {
    id: "text-file",
    messages: [{ caption: "Packing list", ...document("notes", "notes.txt", "text/plain", 23) }],
  },
  {
    id: "long-text-file",
    messages: [document("transactions", "transactions.csv", "text/csv", bytes(csv).length)],
  },
  {
    id: "big-picture",
    messages: [document("screenshot", "screenshot.png", "image/png", 8_493_056)],
  },
  { id: "binary", messages: [document("export", "export.bin", undefined, elf.length)] },
  {
    id: "gif",
    messages: [
      {
        animation: {
          file_id: "gif",
          file_unique_id: "gif-u",
          file_name: "giphy.mp4",
          mime_type: "video/mp4",
          duration: 3,
          width: 480,
          height: 270,
          file_size: 14,
        },
        ...document("gif", "giphy.mp4", "video/mp4", 14),
      },
    ],
  },
  {
    id: "video",
    messages: [
      {
        caption: "First steps!",
        video: {
          file_id: "video",
          file_unique_id: "video-u",
          duration: 14,
          width: 1080,
          height: 1920,
          mime_type: "video/mp4",
          file_size: 8812345,
        },
      },
    ],
  },
  {
    id: "voice",
    messages: [
      {
        voice: {
          file_id: "voice",
          file_unique_id: "voice-u",
          duration: 7,
          mime_type: "audio/ogg",
          file_size: 28455,
        },
      },
    ],
  },
  {
    id: "video-note",
    messages: [
      {
        video_note: {
          file_id: "note",
          file_unique_id: "note-u",
          length: 384,
          duration: 9,
          file_size: 1204331,
        },
      },
    ],
  },
  {
    id: "audio",
    messages: [
      {
        audio: {
          file_id: "audio",
          file_unique_id: "audio-u",
          duration: 1834,
          performer: "Ada",
          title: "Interview",
          file_name: "interview.mp3",
          mime_type: "audio/mpeg",
          file_size: 6291456,
        },
      },
    ],
  },
  {
    id: "sticker",
    messages: [
      {
        sticker: {
          file_id: "sticker",
          file_unique_id: "sticker-u",
          type: "regular",
          width: 512,
          height: 512,
          is_animated: false,
          is_video: false,
          emoji: "😀",
          set_name: "Cats",
          file_size: 23456,
        },
      },
    ],
  },
  { id: "location", messages: [{ location: { latitude: 35.2324, longitude: 139.1069 } }] },
  {
    id: "venue",
    messages: [
      {
        location: { latitude: 35.2324, longitude: 139.1069 },
        venue: {
          location: { latitude: 35.2324, longitude: 139.1069 },
          title: "Hakone Open-Air Museum",
          address: "1121 Ninotaira, Hakone",
        },
      },
    ],
  },
  {
    id: "contact",
    messages: [{ contact: { phone_number: "+6591234567", first_name: "Ada", last_name: "Tan" } }],
  },
  {
    id: "poll",
    messages: [
      {
        poll: {
          id: "5012",
          question: "Dinner?",
          options: [
            { text: "Ramen", voter_count: 0 },
            { text: "Sushi", voter_count: 0 },
          ],
          total_voter_count: 0,
          is_closed: false,
          is_anonymous: true,
          type: "regular",
          allows_multiple_answers: false,
        },
      },
    ],
  },
  { id: "dice", messages: [{ dice: { emoji: "🎲", value: 4 } }] },
  {
    id: "too-big",
    messages: [
      { caption: "Our trip", ...document("trip", "trip.mov", "video/quicktime", 327155712) },
    ],
  },
  { id: "failed", messages: [document("gone", "plan.pdf", "application/pdf", 1048576)] },
  {
    id: "stalled",
    messages: [document("photos", "site-photos.zip", "application/zip", 19922944)],
  },
  {
    id: "unknown-size",
    messages: [
      {
        document: {
          file_id: "dump",
          file_unique_id: "dump-u",
          file_name: "dump.sql",
          mime_type: "application/sql",
        },
      },
    ],
  },
  {
    id: "album",
    messages: [
      { media_group_id: "13477021", caption: "Trip photos", ...photo("photo-1", 184233) },
      { media_group_id: "13477021", ...photo("photo-2", 201544) },
      { media_group_id: "13477021", ...photo("photo-3", 176004) },
    ],
  },
  {
    id: "photo-then-question",
    messages: [photo("photo-3", 176004), { text: "what plant is this?" }],
  },
  {
    id: "forwarded",
    messages: [
      {
        forward_origin: {
          type: "user",
          sender_user: { id: 222, is_bot: false, first_name: "Chanel" },
          date: 1797400000,
        },
        ...photo("photo-3", 176004),
      },
    ],
  },
  {
    id: "reply",
    messages: [
      { message_id: 500, ...photo("photo-2", 201544) },
      {
        text: "what about this one?",
        reply_to_message: {
          message_id: 500,
          date: 1797490000,
          chat: { id: 42, type: "private" },
          ...photo("photo-2", 201544),
        },
      },
    ],
  },
];

const asUpdate = (id: number, fields: Record<string, unknown>): Update => {
  const messageId = typeof fields.message_id === "number" ? fields.message_id : id;
  const message = {
    message_id: id,
    date: 1797500000 + id,
    chat: { id: 42, type: "private" },
    from: { id: 7, is_bot: false, first_name: "Thomas" },
    ...fields,
  };

  return {
    update_id: 9000 + id,
    message: {
      message_id: messageId,
      chat: { id: 42, type: "private" },
      from: { id: 7, first_name: "Thomas" },
      ...(typeof fields.text === "string" ? { text: fields.text } : {}),
    },
    raw: { update_id: 9000 + id, message },
  };
};

const Queued = Schema.Struct({
  content: Content,
  forwardedFrom: Schema.optionalKey(Schema.String),
  repliedTo: Schema.optionalKey(RepliedTo),
  receivedAt: Schema.Int,
});

const shown = (part: Prompt.UserMessagePart) =>
  part.type === "file"
    ? {
        type: "file",
        mediaType: part.mediaType,
        ...(part.fileName === undefined ? {} : { name: part.fileName }),
        bytes: part.data instanceof Uint8Array ? part.data.length : null,
      }
    : { type: "text", text: part.text };

it.live(
  "writes what the model gets for each kind of Telegram message to the workbench reference",
  () =>
    Effect.gen(function* () {
      const api = yield* startTelegramApi(Redacted.value(bot.token), hosted);

      const reference = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));

        const completed = Effect.flatMap(
          sql<{ readonly id: string }>`select distinct thread_id as id from queue`,
          Effect.forEach(({ id }) => completeWaiting(id)),
        );
        let next = 1;
        const sent = yield* Effect.forEach(scenarios, (scenario) =>
          Effect.forEach(scenario.messages, (fields) => {
            const update = asUpdate(next++, fields);

            return received(bot.username, update).pipe(
              Effect.andThen(givingUpOnStalls(api, completed)),
              Effect.as(update.raw),
            );
          }),
        );
        const queued = yield* sql<{ readonly id: string; readonly data: string }>`
          select id, data from queue order by seq
        `;
        const contents = yield* Effect.forEach(queued, ({ data }) =>
          Effect.map(
            Schema.decodeEffect(Schema.fromJsonString(Queued))(data),
            ({ repliedTo, ...rest }) => ({
              ...rest,
              ...(repliedTo === undefined
                ? {}
                : {
                    repliedTo: {
                      ...repliedTo,
                      queueId: String(401 + queued.findIndex(({ id }) => id === repliedTo.queueId)),
                    },
                  }),
            }),
          ),
        );

        let index = 0;

        return yield* Effect.forEach(scenarios, (scenario, at) =>
          Effect.gen(function* () {
            const stored = scenario.messages.map(() => {
              const data = contents[index] ?? { receivedAt: 0, content: [] };
              index += 1;

              return { event: 400 + index, ...data };
            });
            const events = stored.map(({ event, ...data }): Event => ({
              id: String(event),
              seq: event,
              threadId: side,
              type: "input",
              data: { queueId: String(event), authorId: owner, ...data },
              createdAt: 0,
            }));
            const start: Event = {
              id: "start",
              seq: 0,
              threadId: side,
              type: "instructions",
              data: { sections: [], tools: {}, timeZone: "Asia/Singapore" },
              createdAt: 0,
            };
            const files = yield* loadFiles(events);
            const promptFor = (workspace: boolean) =>
              buildPrompt([start, ...events], {
                files,
                workspace,
              }).content.flatMap((message) =>
                message.role === "user" ? message.content.map(shown) : [],
              );

            return {
              id: scenario.id,
              telegram: sent[at],
              stored,
              prompt: { plain: promptFor(false), workspace: promptFor(true) },
            };
          }),
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(inProcess, toListeners).pipe(
            Layer.provideMerge(
              inNewDataDirectory(Layer.mergeAll(serverDatabase(api.url), LocalFiles.layer)),
            ),
          ),
        ),
      );

      yield* Effect.promise(() =>
        expect(`${JSON.stringify(reference, null, 2)}\n`).toMatchFileSnapshot(
          "../../../web/src/workbench/telegram-reference.json",
        ),
      );
    }).pipe(Effect.provide(TestClock.layer()), Effect.scoped),
);
