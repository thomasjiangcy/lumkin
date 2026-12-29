import { Schema } from "effect";

export const UpdateRequest = Schema.Struct({
  to: Schema.String,
  step: Schema.Literals(["asked", "started", "failed"]),
});

export type UpdateRequest = typeof UpdateRequest.Type;
