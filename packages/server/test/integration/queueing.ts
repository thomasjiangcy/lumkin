import { Effect } from "effect";

import type { Claim } from "#thread/claims.ts";
import { readEvents } from "#thread/events.ts";
import { addToQueue, type NewRow, takeFromQueue } from "#thread/queue.ts";

type Message = Extract<NewRow, { readonly kind: "message" }>["data"];

export const addInput = Effect.fnUntraced(function* ({
  threadId,
  data,
}: {
  readonly threadId: string;
  readonly data: Message;
}) {
  const row = { kind: "message" as const, data };

  return { ...(yield* addToQueue(threadId, row)), threadId, ...row };
});

export const takeInputs = Effect.fnUntraced(function* (claim: Claim) {
  const before = yield* readEvents(claim.threadId);
  yield* takeFromQueue(claim, { transcribed: true });

  return (yield* readEvents(claim.threadId)).slice(before.length);
});
