import { Effect, Option } from "effect";

import { awaitsFile, awaitsWords, type Content } from "@lumkin/api/content.ts";
import { personFor } from "#people.ts";
import { threadChanged } from "#thread/events.ts";
import { changeContent, waitingInputs } from "#thread/queue.ts";
import { sendMessage } from "#thread/threads.ts";
import { type Channel, type Message, readSaved } from "./channel.ts";
import { said } from "./said.ts";
import { withName } from "./tags.ts";
import { forgetCorrection, keepCorrection, keptCorrections, linkedState } from "./threads.ts";

type Linked = { readonly id: string; readonly threadId: string };

const text = (words: string) => ({ type: "text" as const, text: words });

const corrected = (message: Message, before: Content): Content => {
  const files = before.filter(({ type }) => type === "file");

  if (message.enclosed !== undefined && files.length === 0) {
    return [text(said(message))];
  }
  return [...(message.text === "" ? [] : [text(message.text)]), ...files];
};

const tell = Effect.fnUntraced(function* (
  { provider }: Channel,
  { id, threadId }: Linked,
  queueId: string,
  message: Message,
) {
  const { from, editedAt } = message;

  if (from !== undefined) {
    yield* sendMessage(
      threadId,
      yield* personFor(provider, from.id, from.name),
      corrected(message, []),
      { corrects: queueId, receivedAt: editedAt },
    );
  }
  yield* forgetCorrection(id, queueId);
});

export const tellCorrections = Effect.fn("external.tellCorrections")(function* (
  channel: Channel,
  linked: Linked,
) {
  for (const { queueId, payload } of yield* keptCorrections(linked.id)) {
    const message = readSaved(channel, payload);

    if (Option.isSome(message)) {
      yield* tell(channel, linked, queueId, yield* withName(channel, linked.id, message.value));
    }
  }
});

export const correct = Effect.fn("external.correct")(function* (
  channel: Channel,
  linked: Linked,
  queueId: string,
  edited: Message,
) {
  const message = yield* withName(channel, linked.id, edited);
  const waiting = (yield* waitingInputs(linked.threadId)).find(
    ({ id, data }) => id === queueId || ("corrects" in data && data.corrects === queueId),
  );

  const isChanging = waiting?.data.content.some((part) => awaitsFile(part) || awaitsWords(part));

  if (waiting !== undefined && !isChanging) {
    yield* changeContent(waiting.id, corrected(message, waiting.data.content));
    yield* threadChanged(linked.threadId);
    return;
  }
  const isWorking = Option.exists(
    yield* linkedState(channel.provider, linked.threadId),
    ({ working }) => working,
  );

  yield* isWorking ? tell(channel, linked, queueId, message) : keepCorrection(linked.id, queueId);
});
