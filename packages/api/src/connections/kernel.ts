import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const KernelConnection = Schema.Struct({
  key: Schema.Redacted(Schema.NonEmptyString),
});

export const KernelGroup = HttpApiGroup.make("kernel")
  .add(
    HttpApiEndpoint.post("connect", "/connections/kernel", {
      payload: KernelConnection,
      error: [
        HttpApiError.BadRequestNoContent,
        HttpApiError.UnprocessableEntityNoContent,
        HttpApiError.ServiceUnavailableNoContent,
      ],
    }),
  )
  .middleware(SignedIn);
