import { basename } from "node:path";

import { Effect, Option, Stream } from "effect";
import { HttpServerResponse } from "effect/http";

import { Environments } from "#environment/environments.ts";
import { dispositionOf, unableToRun } from "#files/download.ts";
import { mediaTypeNamed } from "#files/media-type.ts";
import { readEvent } from "./events.ts";

export const downloadStepFile = Effect.fn("thread.downloadStepFile")(function* (
  threadId: string,
  eventId: string,
) {
  const event = yield* readEvent(eventId);
  const path = Option.flatMap(event, (found) =>
    found.threadId === threadId && found.type === "tool-finished"
      ? Option.fromUndefinedOr(found.data.file?.path)
      : Option.none(),
  );

  if (Option.isNone(path)) {
    return Option.none();
  }

  const { forThread } = yield* Environments;
  const { readFile } = yield* forThread(threadId);
  const contents = readFile(path.value);
  const readable = yield* Effect.option(Stream.runHead(contents));

  return Option.map(readable, () =>
    HttpServerResponse.stream(Stream.orDie(contents), {
      contentType: mediaTypeNamed(path.value),
      headers: {
        "content-disposition": dispositionOf("attachment", basename(path.value)),
        ...unableToRun,
        "cache-control": "private, no-store",
      },
    }),
  );
});
