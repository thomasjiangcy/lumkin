import { Option, Schema } from "effect";

import { Dimensions } from "@lumkin/api/content.ts";
import type { SentFile } from "#external/channel.ts";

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

export const fileIn = (
  message: Readonly<Record<string, unknown>>,
  at: { readonly chat: number; readonly message: number },
) =>
  Option.map(attachmentIn(message), ({ fileId, size, mediaType, about }): SentFile => ({
    ref: { ...at, file: fileId },
    mediaType,
    ...(size === undefined ? {} : { size }),
    ...about,
    ...shapeOf(message),
  }));
