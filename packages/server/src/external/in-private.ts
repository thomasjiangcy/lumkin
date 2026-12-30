import { Effect, Option } from "effect";

import type { DrawnAs } from "@lumkin/api/events.ts";
import { accountOf } from "#control/linked.ts";
import { Member } from "#member/member.ts";
import { privateThread } from "#notifications/place.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { threadFor } from "./threads.ts";

export const sayInPrivate = Effect.fn("external.sayInPrivate")(function* (
  key: string,
  provider: string,
  text: string,
  drawnAs: typeof DrawnAs.Type,
) {
  const { id } = yield* Member;
  const linked = yield* accountOf(provider, id);
  const threadId = Option.isNone(linked)
    ? yield* privateThread()
    : (yield* threadFor(provider, linked.value.account, "private")).threadId;

  yield* sayOnce(key, threadId, text, drawnAs);
});
