import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const ApplePushGroup = HttpApiGroup.make("applePush")
  .add(
    HttpApiEndpoint.post("connect", "/connections/apple-push", {
      payload: Schema.Struct({
        id: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
        key: Schema.Redacted(Schema.NonEmptyString),
      }),
      error: [
        HttpApiError.ForbiddenNoContent,
        HttpApiError.BadRequestNoContent,
        HttpApiError.ConflictNoContent,
        HttpApiError.ServiceUnavailableNoContent,
      ],
    }),
  )
  .middleware(SignedIn);
