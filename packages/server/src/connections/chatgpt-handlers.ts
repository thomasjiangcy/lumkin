import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { modelConnected } from "#model/connector.ts";
import { ChatGpt } from "./chatgpt.ts";

export const ChatGptHandlers = HttpApiBuilder.group(
  MemberApi,
  "chatGpt",
  Effect.fn(function* (handlers) {
    const chatGpt = yield* ChatGpt;

    return handlers
      .handle("signIn", () => Effect.orDie(chatGpt.signIn))
      .handle("finish", ({ payload }) =>
        chatGpt.finish(payload.address).pipe(
          Effect.andThen(modelConnected("chatgpt_plan")),
          Effect.catchTag("SignInFailed", ({ reason }) =>
            Effect.andThen(
              Effect.logWarning(`Signing in to ChatGPT didn't work: ${reason}`),
              Effect.fail(new HttpApiError.BadRequest()),
            ),
          ),
          Effect.orDie,
        ),
      );
  }),
);
