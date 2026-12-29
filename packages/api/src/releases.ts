import { Schema } from "effect";

export const ReleaseNotice = Schema.Struct({
  version: Schema.String,
  running: Schema.String,
  news: Schema.Array(Schema.String),
  step: Schema.Literals(["ready", "updating", "failed"]),
});
