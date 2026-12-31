import { Effect } from "effect";

import type { Ask } from "@lumkin/api";
import type { Connected } from "@lumkin/api/providers.ts";
import type { Words } from "@lumkin/words/en.ts";
import { privateThread } from "#notifications/place.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, allOpenAsks, type Asking, openAsk } from "#thread/asks.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";

export const askInPrivate = Effect.fn("member.askInPrivate")(function* (
  key: string,
  asking: Asking,
  textIn: (words: Words) => string,
) {
  const threadId = yield* privateThread();

  if (yield* openAsk(threadId, key, asking)) {
    yield* sayOnce(key, threadId, textIn(yield* ownersWords));
    yield* carryOn(threadId);
  }
});

export const settleAsks = Effect.fn("member.settleAsks")(function* (
  connected: typeof Connected.Type,
  settled: (ask: typeof Ask.Type) => { readonly result: string; readonly quiet: boolean },
) {
  for (const { thread, ask } of yield* allOpenAsks()) {
    if (ask.kind === connected.kind) {
      const { result, quiet } = settled(ask);

      yield* acceptAsk(thread, ask.toolCallId, result, connected, quiet);
      yield* carryOn(thread);
    }
  }
});
