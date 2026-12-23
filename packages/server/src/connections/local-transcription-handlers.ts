import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import { cancelLocal, chooseLocal, localStatus } from "#transcription/local/choosing.ts";

const onlyOperator = Effect.gen(function* () {
  if (!(yield* Effect.orDie(isOperator))) {
    return yield* new HttpApiError.Forbidden();
  }
});

export const LocalTranscriptionHandlers = HttpApiBuilder.group(
  MemberApi,
  "localTranscription",
  Effect.fn(function* (handlers) {
    const scope = yield* Effect.scope;

    return handlers
      .handle("status", () => Effect.andThen(onlyOperator, localStatus))
      .handle("choose", () => Effect.andThen(onlyOperator, chooseLocal(scope)))
      .handle("cancel", () => Effect.andThen(onlyOperator, cancelLocal()));
  }),
);
