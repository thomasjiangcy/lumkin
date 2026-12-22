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

export const VoiceNote = Schema.Struct({ seconds: Schema.Int });

export const lengthOf = ({ seconds }: typeof VoiceNote.Type) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export const StoredFile = Schema.Struct({
  type: Schema.Literal("file"),
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  name: Schema.optionalKey(Schema.String),
  voiceNote: Schema.optionalKey(VoiceNote),
  origin: Schema.optionalKey(Origin),
});

export const MissingFile = Schema.Struct({
  type: Schema.Literal("file"),
  mediaType: Schema.String,
  size: Schema.optionalKey(Schema.Int),
  name: Schema.optionalKey(Schema.String),
  overLimit: Schema.optionalKey(Schema.Int),
  voiceNote: Schema.optionalKey(VoiceNote),
  origin: Origin,
});

export const File = Schema.Union([StoredFile, MissingFile]);

export const Content = Schema.Array(Schema.Union([Text, File]));
export type Content = typeof Content.Type;
