import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { modelConnected } from "#thread/answers.ts";
import { OpenAiApi } from "./openai-api.ts";

export const OpenAiApiHandlers = HttpApiBuilder.group(
  LumkinApi,
  "openAiApi",
  Effect.fn(function* (handlers) {
    const openAiApi = yield* OpenAiApi;

    return handlers.handle("connect", ({ payload }) =>
      openAiApi.connect(payload).pipe(Effect.andThen(modelConnected("openai_api")), Effect.orDie),
    );
  }),
);
