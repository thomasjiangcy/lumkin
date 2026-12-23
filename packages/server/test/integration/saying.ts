import { Effect } from "effect";

import { turnFinished } from "@lumkin/api/events.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent } from "#thread/events.ts";
import { addInput, takeInputs } from "#thread/queue.ts";

export const says = (threadId: string, authorId: string) =>
  Effect.gen(function* () {
    yield* addInput({ threadId, data: { authorId, content: [{ type: "text", text: "Hi." }] } });
    const claim = yield* Effect.flatMap(claimThread(), Effect.fromOption);
    yield* takeInputs(claim);
    yield* appendEvent(claim, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(claim);
  });
