import { Schema } from "effect";

export const WhyNotUpdated = Schema.Union([
  Schema.Struct({ reason: Schema.Literals(["sandboxes", "data", "download", "start"]) }),
  Schema.Struct({ reason: Schema.Literal("room"), missing: Schema.Finite }),
]);

export type WhyNotUpdated = typeof WhyNotUpdated.Type;

export const UpdateRequest = Schema.Struct({
  to: Schema.String,
  step: Schema.Literals(["asked", "started", "failed"]),
  because: Schema.optionalKey(WhyNotUpdated),
  told: Schema.optionalKey(Schema.Boolean),
});

export type UpdateRequest = typeof UpdateRequest.Type;
