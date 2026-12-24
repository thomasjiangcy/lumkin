import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { modelConnected } from "#model/connector.ts";
import { AnthropicApi } from "./anthropic-api.ts";

export const AnthropicApiHandlers = HttpApiBuilder.group(
  MemberApi,
  "anthropicApi",
  Effect.fn(function* (handlers) {
    const anthropicApi = yield* AnthropicApi;

    return handlers.handle("connect", ({ payload }) =>
      anthropicApi
        .connect(payload)
        .pipe(Effect.andThen(modelConnected("anthropic_api")), Effect.orDie),
    );
  }),
);
