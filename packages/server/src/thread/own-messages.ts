import { Effect } from "effect";

import { privateThread } from "#notifications/place.ts";
import { addToQueue } from "./queue.ts";
import { Wakeup } from "./wakeup.ts";

export const sayByItself = Effect.fn("thread.sayByItself")(function* (text: string) {
  yield* addToQueue(yield* privateThread(), {
    kind: "notice",
    data: { content: [{ type: "text", text }] },
  });
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
});
