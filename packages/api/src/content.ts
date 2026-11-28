import { Schema } from "effect";

export const Text = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String,
});

/** Refers to contents kept once, under the SHA-256 of their bytes. */
export const File = Schema.Struct({
  type: Schema.Literal("file"),
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  name: Schema.optionalKey(Schema.String),
});

export const Content = Schema.Array(Schema.Union([Text, File]));
export type Content = typeof Content.Type;
