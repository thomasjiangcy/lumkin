import { Effect, Option, Schema } from "effect";

import { awaitsWords, type Content } from "@lumkin/api/content.ts";
import {
  forgetCorrection,
  keepCorrection,
  keptCorrections,
  linkedState,
} from "#external/threads.ts";
import { personFor } from "#people.ts";
import { threadChanged } from "#thread/events.ts";
import { changeInput, waitingInputs } from "#thread/queue.ts";
import { sendMessage } from "#thread/threads.ts";
import { captionOf, said } from "./described.ts";
import { type Payload, Saved, written } from "./written.ts";

type Chat = { readonly id: string; readonly threadId: string };

export const wordsIn = (payload: typeof Payload.Type) =>
  typeof payload.text === "string" ? payload.text : captionOf(payload);

const text = (words: string) => ({ type: "text" as const, text: words });

const corrected = (payload: typeof Payload.Type, before: Content): Content => {
  const files = before.filter(({ type }) => type === "file");

  if (typeof payload.text !== "string" && files.length === 0) {
    return [text(said(payload))];
  }
  const words = wordsIn(payload);

  return [...(words === "" ? [] : [text(words)]), ...files];
};

const tell = Effect.fnUntraced(function* (
  { id, threadId }: Chat,
  queueId: string,
  payload: typeof Payload.Type,
) {
  const from = Option.flatMapNullishOr(written(payload), (message) => message.from);

  if (Option.isSome(from)) {
    yield* sendMessage(
      threadId,
      yield* personFor("telegram", String(from.value.id), from.value.first_name),
      corrected(payload, []),
      {
        corrects: queueId,
        receivedAt: typeof payload.edit_date === "number" ? payload.edit_date * 1000 : undefined,
      },
    );
  }
  yield* forgetCorrection(id, queueId);
});

export const tellCorrections = Effect.fn("telegram.tellCorrections")(function* (chat: Chat) {
  for (const { queueId, payload } of yield* keptCorrections(chat.id)) {
    yield* tell(chat, queueId, yield* Schema.decodeEffect(Saved)(payload).pipe(Effect.orDie));
  }
});

export const correct = Effect.fn("telegram.correct")(function* (
  chat: Chat,
  queueId: string,
  payload: typeof Payload.Type,
) {
  const waiting = (yield* waitingInputs(chat.threadId)).find(
    ({ id, data }) => id === queueId || data.corrects === queueId,
  );

  if (waiting !== undefined && !waiting.data.content.some(awaitsWords)) {
    yield* changeInput(waiting.id, {
      ...waiting.data,
      content: corrected(payload, waiting.data.content),
    });
    yield* threadChanged(chat.threadId);
    return;
  }
  const isWorking = Option.exists(
    yield* linkedState("telegram", chat.threadId),
    ({ working }) => working,
  );

  yield* isWorking ? tell(chat, queueId, payload) : keepCorrection(chat.id, queueId);
});
