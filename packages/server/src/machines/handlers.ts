import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { openAsks } from "#thread/asks.ts";
import { threadNumber } from "#thread/threads.ts";
import { JoinCodes } from "./join-codes.ts";

export const MachineHandlers = HttpApiBuilder.group(
  LumkinApi,
  "machines",
  Effect.fn(function* (handlers) {
    const { codeFor } = yield* JoinCodes;

    return handlers.handle("joinCode", ({ params: { id, toolCallId } }) =>
      Effect.gen(function* () {
        const threadId = yield* Effect.orDie(threadNumber(id));
        const asks = yield* Effect.orDie(openAsks(threadId));

        if (!asks.some((ask) => ask.kind === "machine" && ask.toolCallId === toolCallId)) {
          return yield* new HttpApiError.NotFound();
        }

        const { code, expiresAt } = yield* codeFor({ threadId, toolCallId });

        return { code, expiresAt };
      }),
    );
  }),
);
