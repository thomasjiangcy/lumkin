import { Duration, Effect, Option, Schema, Stream } from "effect";

import { Dimensions } from "@lumkin/api/content.ts";
import type { Origin } from "@lumkin/api/content.ts";
import type { SentFile } from "#external/channel.ts";
import {
  downloadTime,
  type FileSource,
  largeFile,
  SourceGone,
  SourceUnavailable,
} from "#files/sources.ts";
import { provider, WhatsApp } from "./whatsapp.ts";

const Kind = Schema.Literals(["image", "video", "audio", "document", "sticker"]);

export const Ref = Schema.Struct({ kind: Kind, path: Schema.String, key: Schema.String });

const maybe = <S extends Schema.Constraint>(schema: S) => Schema.optionalKey(Schema.NullOr(schema));

const Sent = Schema.Struct({
  directPath: Schema.String,
  mediaKey: Schema.String,
  mimetype: maybe(Schema.String),
  fileLength: maybe(Schema.Union([Schema.Finite, Schema.FiniteFromString])),
  fileName: maybe(Schema.String),
  title: maybe(Schema.String),
  seconds: maybe(Schema.Int),
  ptt: maybe(Schema.Boolean),
});

interface Looks {
  readonly kind: typeof Kind.Type;
  readonly usually: string;
  readonly name?: string;
  readonly recorded?: true;
}

const kinds: Readonly<Record<string, Looks>> = {
  imageMessage: { kind: "image", usually: "image/jpeg", name: "photo.jpg" },
  videoMessage: { kind: "video", usually: "video/mp4" },
  ptvMessage: { kind: "video", usually: "video/mp4", recorded: true },
  audioMessage: { kind: "audio", usually: "audio/ogg" },
  documentMessage: { kind: "document", usually: "application/octet-stream", name: "file" },
  stickerMessage: { kind: "sticker", usually: "image/webp", name: "sticker.webp" },
};

export const fileIn = (kindOfMessage: string, sent: unknown): Option.Option<SentFile> => {
  const looks = kinds[kindOfMessage];

  if (looks === undefined) {
    return Option.none();
  }
  return Option.map(Schema.decodeUnknownOption(Sent)(sent), (file) => {
    const { kind, usually, recorded = file.ptt === true ? true : undefined } = looks;
    const name = file.fileName || file.title || looks.name;
    const [mediaType = usually] = (file.mimetype || usually).split(";");

    return {
      ref: { kind, path: file.directPath, key: file.mediaKey },
      mediaType: mediaType.trim(),
      ...(file.fileLength ? { size: file.fileLength } : {}),
      ...(name === undefined ? {} : { name }),
      ...(file.seconds ? { seconds: file.seconds } : {}),
      ...(recorded === undefined ? {} : { recorded }),
      ...(kind === "video"
        ? Option.match(Schema.decodeUnknownOption(Dimensions)(sent), {
            onNone: () => ({}),
            onSome: ({ width, height }) => ({ dimensions: { width, height } }),
          })
        : {}),
    };
  });
};

const forLargeOnes = Duration.minutes(30);

const unavailable = () => new SourceUnavailable();

export const downloadThrough = Effect.fn("whatsapp.download")(function* (
  whatsApp: typeof WhatsApp.Service,
  ref: Origin["ref"],
  size = 0,
) {
  const { kind, path, key } = yield* Schema.decodeUnknownEffect(Ref)(ref).pipe(
    Effect.mapError(() => new SourceGone()),
  );
  const contents = yield* whatsApp.download(kind, path, key).pipe(
    Effect.catchTags({
      WhatsAppRefused: ({ code }) =>
        Effect.fail(code < 500 ? new SourceGone() : new SourceUnavailable()),
      WhatsAppUnavailable: () => Effect.fail(new SourceUnavailable()),
    }),
  );

  return contents.pipe(
    Stream.mapError(unavailable),
    Stream.interruptWhen(
      Effect.andThen(
        Effect.sleep(size > largeFile ? forLargeOnes : downloadTime),
        Effect.fail(new SourceUnavailable()),
      ),
    ),
  );
});

export const whatsAppFiles = Effect.map(WhatsApp, (whatsApp): FileSource => ({
  source: provider,
  name: "WhatsApp",
  fetch: (ref, size) => Stream.unwrap(downloadThrough(whatsApp, ref, size)),
}));
