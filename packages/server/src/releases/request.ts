import { Schema } from "effect";

export const WhyNotUpdated = Schema.Literals(["sandboxes", "room", "data", "download", "start"]);

export type WhyNotUpdated = typeof WhyNotUpdated.Type;

export const UpdateRequest = Schema.Struct({
  to: Schema.String,
  step: Schema.Literals(["asked", "started", "failed"]),
  because: Schema.optionalKey(WhyNotUpdated),
  told: Schema.optionalKey(Schema.Boolean),
});

export type UpdateRequest = typeof UpdateRequest.Type;
