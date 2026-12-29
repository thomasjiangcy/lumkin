import { dirname } from "node:path";

import { Effect, FileSystem, Stream } from "effect";

import { awaitsWords, type Content, type StoredFile } from "@lumkin/api/content.ts";
import { whileRoomIn } from "#disk.ts";
import { FileError, FileStore } from "#files/store.ts";
import { limited } from "#files/uploads.ts";
import { type Recording, Transcription } from "#transcription/transcription.ts";
import { join } from "./attachments.ts";
import { threadChanged } from "./events.ts";
import { changeInput, waitingInputs } from "./queue.ts";

const written = Effect.fnUntraced(function* (recording: Recording) {
  const { transcribe } = yield* Transcription;

  return yield* transcribe(recording).pipe(
    Effect.match({
      onSuccess: (text) => ({ text }),
      onFailure: ({ why, until }) => ({
        missing: why,
        ...(until === undefined ? {} : { until }),
      }),
    }),
  );
});

export const transcriptOf = Effect.fn("recordings.transcriptOf")(function* ({
  hash,
  size,
}: Pick<typeof StoredFile.Type, "hash" | "size">) {
  const store = yield* FileStore;

  return yield* written({
    size,
    read: (offset, bytesToRead) =>
      Stream.runCollect(store.get(hash, { offset, bytesToRead })).pipe(
        Effect.tapError((error) => Effect.logWarning("Couldn't read a recording", { hash, error })),
        Effect.map(join),
      ),
  });
});

export const transcriptOfUnsent = Effect.fn("recordings.transcriptOfUnsent")(function* <E>(
  contents: Stream.Stream<Uint8Array, E>,
) {
  const fs = yield* FileSystem.FileSystem;
  const place = yield* fs.makeTempFileScoped();
  yield* Stream.run(whileRoomIn(dirname(place), limited(contents)), fs.sink(place));
  const { size } = yield* fs.stat(place);

  return yield* written({
    size: Number(size),
    read: (offset, bytesToRead) =>
      Stream.runCollect(fs.stream(place, { offset, bytesToRead })).pipe(
        Effect.map(join),
        Effect.mapError(({ message }) => new FileError({ reason: "Other", message })),
      ),
  });
}, Effect.scoped);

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
