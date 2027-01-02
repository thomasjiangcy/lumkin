import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";
import { KeyProvider } from "../providers.ts";

export const ModelKey = Schema.Struct({
  provider: KeyProvider,
  key: Schema.Redacted(Schema.NonEmptyString),
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
});

export const ModelKeyGroup = HttpApiGroup.make("modelKeys")
  .add(
    HttpApiEndpoint.post("connect", "/connections/model-key", {
      payload: ModelKey,
      error: [HttpApiError.BadRequestNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .middleware(SignedIn);
