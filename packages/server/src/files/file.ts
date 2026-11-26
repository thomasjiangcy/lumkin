import { Schema } from "effect";

/** Refers to contents kept once, under the SHA-256 of their bytes. */
export const File = Schema.Struct({
  type: Schema.Literal("file"),
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
  name: Schema.optionalKey(Schema.String),
});
