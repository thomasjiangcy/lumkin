import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const AnthropicConnection = Schema.Struct({
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
  key: Schema.Redacted(Schema.NonEmptyString),
  model: Schema.optionalKey(Schema.NonEmptyString),
  contextWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export const AnthropicApiGroup = HttpApiGroup.make("anthropicApi")
  .add(HttpApiEndpoint.post("connect", "/connections/anthropic", { payload: AnthropicConnection }))
  .middleware(SignedIn);
