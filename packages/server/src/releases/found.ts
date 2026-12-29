import { Schema } from "effect";

export const News = Schema.Struct({
  en: Schema.Array(Schema.String),
  "zh-Hans": Schema.Array(Schema.String),
});

export const FoundRelease = Schema.Struct({
  version: Schema.String,
  news: News,
  skipped: Schema.Boolean,
});

export type FoundRelease = typeof FoundRelease.Type;

export const ToldRelease = Schema.Struct({
  version: Schema.String,
  provider: Schema.String,
  externalId: Schema.String,
  messageId: Schema.String,
  text: Schema.String,
  card: Schema.String,
  at: Schema.Int,
});

export type ToldRelease = typeof ToldRelease.Type;
