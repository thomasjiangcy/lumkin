import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const OpenAiConnection = Schema.Struct({
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
  key: Schema.optionalKey(Schema.Redacted(Schema.NonEmptyString)),
  model: Schema.optionalKey(Schema.NonEmptyString),
  contextWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export const OpenAiApiGroup = HttpApiGroup.make("openAiApi")
  .add(HttpApiEndpoint.post("connect", "/connections/openai", { payload: OpenAiConnection }))
  .middleware(SignedIn);
