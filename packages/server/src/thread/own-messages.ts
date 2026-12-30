import { Effect } from "effect";

import type { DrawnAs } from "@lumkin/api/events.ts";
import { privateThread } from "#notifications/place.ts";
import { addToQueue, addToQueueOnce } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";

const wake = Effect.flatMap(Wakeup, ({ wake }) => wake);

const contentOf = (text: string) => [{ type: "text" as const, text }];

export const sayByItself = Effect.fn("thread.sayByItself")(function* (text: string) {
  yield* addToQueue(yield* privateThread(), {
    kind: "notice",
    data: { content: contentOf(text) },
  });
  yield* wake;
});

export const sayOnce = Effect.fn("thread.sayOnce")(function* (
  key: string,
  threadId: string,
  text: string,
  drawnAs?: typeof DrawnAs.Type,
) {
  yield* addToQueueOnce(key, threadId, {
    kind: "notice",
    data: { ...(drawnAs === undefined ? {} : { drawnAs }), content: contentOf(text) },
  });
  yield* wake;
});

export const noteOnce = Effect.fn("thread.noteOnce")(function* (
  key: string,
  threadId: string,
  about: string,
  result: string,
) {
  yield* addToQueueOnce(key, threadId, {
    kind: "card-answer",
    data: { answered: { toolCallId: about, answer: "settled", result }, quiet: true },
  });
  yield* wake;
});
