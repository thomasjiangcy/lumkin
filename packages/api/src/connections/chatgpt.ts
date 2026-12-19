import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const ChatGptGroup = HttpApiGroup.make("chatGpt")
  .add(
    HttpApiEndpoint.post("signIn", "/connections/chatgpt/sign-in", {
      success: Schema.Struct({ url: Schema.String }),
    }),
  )
  .add(
    HttpApiEndpoint.post("finish", "/connections/chatgpt/finish", {
      payload: Schema.Struct({ address: Schema.Redacted(Schema.String) }),
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .middleware(SignedIn);
