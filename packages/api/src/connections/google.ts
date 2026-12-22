import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const GoogleStatus = Schema.Struct({
  clientSaved: Schema.Boolean,
  canSetUp: Schema.Boolean,
  accounts: Schema.Array(Schema.String),
});

export const GoogleClient = Schema.Struct({
  clientId: Schema.NonEmptyString,
  secret: Schema.Redacted(Schema.NonEmptyString),
});

export const GoogleGroup = HttpApiGroup.make("google")
  .add(HttpApiEndpoint.get("status", "/connections/google", { success: GoogleStatus }))
  .add(
    HttpApiEndpoint.post("saveClient", "/connections/google/client", {
      payload: GoogleClient,
      error: [HttpApiError.BadRequestNoContent, HttpApiError.ForbiddenNoContent],
    }),
  )
  .middleware(SignedIn);
