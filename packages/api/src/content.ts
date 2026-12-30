import { Schema } from "effect";

export const Text = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String,
});

export const Origin = Schema.Struct({
  source: Schema.String,
  ref: Schema.Json,
});
export type Origin = typeof Origin.Type;

export const isAudio = (mediaType: string) => mediaType.startsWith("audio/");

export const isVideo = (mediaType: string) => mediaType.startsWith("video/");

export const canTranscribe = (mediaType: string) => isAudio(mediaType) || isVideo(mediaType);

export const lengthOf = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const Side = Schema.Int.check(Schema.isGreaterThan(0));

export const Dimensions = Schema.Struct({ width: Side, height: Side });

export const NoTranscript = Schema.Literals([
  "not-connected",
  "refused",
  "account",
  "outdated",
  "used-up",
  "unavailable",
  "unusable",
]);

export const Transcript = Schema.Union([
  Schema.Struct({ text: Schema.String }),
  Schema.Struct({ missing: NoTranscript, until: Schema.optionalKey(Schema.Int) }),
]);

export const StoredFile = Schema.Struct({
  type: Schema.Literal("file"),
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  name: Schema.optionalKey(Schema.String),
  seconds: Schema.optionalKey(Schema.Int),
  dimensions: Schema.optionalKey(Dimensions),
  recorded: Schema.optionalKey(Schema.Literal(true)),
  transcript: Schema.optionalKey(Transcript),
  origin: Schema.optionalKey(Origin),
});

export const MissingFile = Schema.Struct({
  type: Schema.Literal("file"),
  mediaType: Schema.String,
  size: Schema.optionalKey(Schema.Int),
  name: Schema.optionalKey(Schema.String),
  overLimit: Schema.optionalKey(Schema.Int),
  awaited: Schema.optionalKey(Schema.Literal(true)),
  seconds: Schema.optionalKey(Schema.Int),
  dimensions: Schema.optionalKey(Dimensions),
  recorded: Schema.optionalKey(Schema.Literal(true)),
  origin: Origin,
});

export const File = Schema.Union([StoredFile, MissingFile]);

export const Content = Schema.Array(Schema.Union([Text, File]));
export type Content = typeof Content.Type;

export const awaitsFile = (
  part: Content[number],
): part is typeof MissingFile.Type & { readonly awaited: true } =>
  part.type === "file" && "awaited" in part && part.awaited === true;

export const awaitsWords = (
  part: Content[number],
): part is typeof StoredFile.Type & { readonly recorded: true } =>
  part.type === "file" &&
  "hash" in part &&
  part.recorded === true &&
  canTranscribe(part.mediaType) &&
  part.transcript === undefined;
