import { Effect, Stream } from "effect";

import { awaitsWords, type Content, type StoredFile } from "@lumkin/api/content.ts";
import { FileStore } from "#files/store.ts";
import { Transcription } from "#transcription/transcription.ts";
import { join } from "./attachments.ts";
import { threadChanged } from "./events.ts";
import { changeInput, waitingInputs } from "./queue.ts";

export const transcriptOf = Effect.fn("recordings.transcriptOf")(function* ({
  hash,
  size,
}: Pick<typeof StoredFile.Type, "hash" | "size">) {
  const store = yield* FileStore;
  const { transcribe } = yield* Transcription;

  return yield* transcribe({
    size,
    read: (offset, bytesToRead) =>
      Stream.runCollect(store.get(hash, { offset, bytesToRead })).pipe(
        Effect.tapError((error) => Effect.logWarning("Couldn't read a recording", { hash, error })),
        Effect.map(join),
      ),
  }).pipe(
    Effect.match({
      onSuccess: (text) => ({ text }),
      onFailure: ({ why, until }) => ({
        missing: why,
        ...(until === undefined ? {} : { until }),
      }),
    }),
  );
});

export const withWords = Effect.fnUntraced(function* (part: Content[number]) {
  return awaitsWords(part) ? { ...part, transcript: yield* transcriptOf(part) } : part;
});

export const transcribeWaiting = Effect.fn("recordings.transcribeWaiting")(function* (
  threadId: string,
) {
  const recorded = (yield* waitingInputs(threadId)).filter(({ data }) =>
    data.content.some(awaitsWords),
  );

  yield* Effect.forEach(
    recorded,
    ({ id, data }) =>
      Effect.forEach(data.content, withWords).pipe(
        Effect.flatMap((content) => changeInput(id, { ...data, content })),
        Effect.andThen(threadChanged(threadId)),
      ),
    { concurrency: 4, discard: true },
  );
});
