import { Clock, Effect, Option } from "effect";

import { guestName, personFor } from "#people.ts";
import { threadChanged } from "#thread/events.ts";
import { addToQueueOnce } from "#thread/queue.ts";
import { Wakeup } from "#thread/wakeup.ts";
import type { Channel, Response } from "./channel.ts";
import { answered } from "./answers.ts";
import { startOf } from "./messages.ts";
import { findThread, recordedAs, saidLast } from "./threads.ts";

const asks = (text: string) => /[?？][*_~)"'”’]*(\s|$)/u.test(text);

export const responded = Effect.fn("external.responded")(function* (
  channel: Channel,
  { id, external, by, at, to, response }: Response,
) {
  const { provider } = channel;
  const linked = yield* findThread(provider, external.id);

  if (Option.isNone(linked)) {
    return;
  }
  const { id: externalThreadId, threadId } = linked.value;

  if (response.kind !== "reaction") {
    yield* answered(channel, externalThreadId, to, by, response, at);
    return;
  }
  const { reaction } = response;
  const known = Option.getOrUndefined(yield* recordedAs(externalThreadId, to));

  if (known === undefined || (known.queueId === null && known.eventId === null)) {
    return;
  }
  const { queueId, eventId } = known;
  const spoken = eventId === null ? null : yield* saidLast(threadId, eventId);
  const authorId = yield* personFor(provider, by.id, by.name);
  const guest = yield* guestName(authorId);
  const answers = reaction !== undefined && spoken !== null && spoken.isLatest && asks(spoken.text);

  yield* addToQueueOnce(`${provider}:${id}`, threadId, {
    kind: "reaction",
    data: {
      authorId,
      ...(Option.isNone(guest) ? {} : { authorName: guest.value }),
      to: {
        ...(queueId === null ? {} : { queueId }),
        ...(eventId === null ? {} : { eventId }),
        ...(spoken === null ? {} : { text: startOf(spoken.text) }),
      },
      ...(reaction === undefined ? {} : { reaction }),
      receivedAt: at ?? (yield* Clock.currentTimeMillis),
      ...(answers ? {} : { quiet: true }),
    },
  });
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
  yield* threadChanged(threadId);
});
