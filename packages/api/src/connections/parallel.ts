import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const ParallelConnection = Schema.Struct({
  key: Schema.Redacted(Schema.NonEmptyString),
});

export const ParallelGroup = HttpApiGroup.make("parallel")
  .add(
    HttpApiEndpoint.post("connect", "/connections/parallel", {
      payload: ParallelConnection,
      error: [HttpApiError.BadRequestNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .middleware(SignedIn);
