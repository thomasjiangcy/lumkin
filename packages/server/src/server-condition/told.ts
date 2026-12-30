import { Schema } from "effect";

export const ToldAboutServer = Schema.Struct({
  disk: Schema.Boolean,
  memoryAt: Schema.NullOr(Schema.Int),
});

export type ToldAboutServer = typeof ToldAboutServer.Type;
