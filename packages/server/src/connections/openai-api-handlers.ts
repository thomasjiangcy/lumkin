import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { modelConnected } from "#model/connector.ts";
import { OpenAiApi } from "./openai-api.ts";

export const OpenAiApiHandlers = HttpApiBuilder.group(
  MemberApi,
  "openAiApi",
  Effect.fn(function* (handlers) {
    const openAiApi = yield* OpenAiApi;

    return handlers.handle("connect", ({ payload }) =>
      openAiApi.connect(payload).pipe(Effect.andThen(modelConnected("openai_api")), Effect.orDie),
    );
  }),
);
