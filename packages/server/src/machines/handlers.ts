import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { Member } from "#member/member.ts";
import { openAsks } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";
import { JoinCodes } from "./join-codes.ts";

export const MachineHandlers = HttpApiBuilder.group(
  MemberApi,
  "machines",
  Effect.fn(function* (handlers) {
    const { codeFor } = yield* JoinCodes;
    const { id: memberId } = yield* Member;

    return handlers.handle("joinCode", ({ params: { id, toolCallId } }) =>
      Effect.gen(function* () {
        const threadId = yield* Effect.orDie(threadIn(id));
        const asks = yield* Effect.orDie(openAsks(threadId));

        if (!asks.some((ask) => ask.kind === "machine" && ask.toolCallId === toolCallId)) {
          return yield* new HttpApiError.NotFound();
        }

        const { code, expiresAt } = yield* codeFor({ memberId, threadId, toolCallId });

        return { code, expiresAt };
      }),
    );
  }),
);
