import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const CloudflareAccount = Schema.Struct({
  accountId: Schema.NonEmptyString,
  token: Schema.Redacted(Schema.NonEmptyString),
});

export const CloudflareGroup = HttpApiGroup.make("cloudflare")
  .add(
    HttpApiEndpoint.post("connect", "/connections/cloudflare", {
      payload: CloudflareAccount,
      error: [
        HttpApiError.BadRequestNoContent,
        HttpApiError.ForbiddenNoContent,
        HttpApiError.ServiceUnavailableNoContent,
      ],
    }),
  )
  .middleware(SignedIn);
