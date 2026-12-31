import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { Id } from "./ids.ts";
import { SignedIn } from "./login.ts";

export const CredentialsAsked = Schema.Struct({
  message: Schema.String,
  group: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.String })),
  credentials: Schema.NonEmptyArray(
    Schema.Struct({
      variable: Schema.String,
      name: Schema.String,
      addresses: Schema.NonEmptyArray(Schema.String),
      asksFor: Schema.Literals(["value", "addresses"]),
      help: Schema.optionalKey(Schema.String),
      page: Schema.optionalKey(Schema.String),
    }),
  ),
});

export const CredentialValue = Schema.Trim.check(
  Schema.isPattern(/^[\x20-\x7e]+$/, { message: "It has characters that can't be sent" }),
);

export const CredentialValues = Schema.Record(
  Schema.String,
  Schema.Redacted(Schema.NonEmptyString),
);

export const CredentialsGroup = HttpApiGroup.make("credentials")
  .add(
    HttpApiEndpoint.post("give", "/threads/:id/asks/:toolCallId/credentials", {
      params: { id: Schema.Union([Schema.Literal("main"), Id]), toolCallId: Schema.String },
      payload: Schema.Struct({ values: CredentialValues }),
      error: [HttpApiError.NotFoundNoContent, HttpApiError.UnprocessableEntityNoContent],
    }),
  )
  .middleware(SignedIn);
