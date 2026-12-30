import { Schema } from "effect";

export const ToldAboutBackups = Schema.Struct({
  since: Schema.Int,
  first: Schema.Boolean,
  behind: Schema.Boolean,
  damaged: Schema.Boolean,
  unchecked: Schema.Boolean,
});

export type ToldAboutBackups = typeof ToldAboutBackups.Type;
