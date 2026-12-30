import { Effect, Struct } from "effect";

import { awaitsFile, awaitsWords, type Content } from "@lumkin/api/content.ts";
import { FileSources } from "#files/sources.ts";
import { upload } from "#files/uploads.ts";
import { threadChanged } from "./events.ts";
import { changeContent, waitingInputs } from "./queue.ts";
import { withWords } from "./recordings.ts";

const withFile = Effect.fn("incomplete.download")(function* (part: Content[number]) {
  if (!awaitsFile(part)) {
    return part;
  }
  const missing = Struct.omit(part, ["awaited"]);
  const source = (yield* FileSources).get(part.origin.source);

  if (source === undefined) {
    return missing;
  }

  return yield* upload(source.fetch(part.origin.ref, part.size), part.mediaType).pipe(
    Effect.map((stored) => ({ ...missing, ...stored })),
    Effect.catchTag("SourceNeedsSetup", () => Effect.succeed(missing)),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning(`Couldn't download a file from ${source.name}`, error._tag),
        missing,
      ),
    ),
  );
});

export const completeWaiting = Effect.fn("incomplete.completeWaiting")(function* (
  threadId: string,
) {
  const incomplete = (yield* waitingInputs(threadId)).filter(({ data }) =>
    data.content.some((part) => awaitsFile(part) || awaitsWords(part)),
  );

  yield* Effect.forEach(
    incomplete,
    ({ id, data }) =>
      Effect.forEach(data.content, (part) => Effect.flatMap(withFile(part), withWords)).pipe(
        Effect.flatMap((content) => changeContent(id, content)),
        Effect.andThen(threadChanged(threadId)),
      ),
    { concurrency: 4, discard: true },
  );
});
