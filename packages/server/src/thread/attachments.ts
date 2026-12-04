import { Effect, Stream } from "effect";

import type { File } from "@lumkin/api/content.ts";
import { FileStore } from "#files/store.ts";
import { type Page, readPage } from "#tools/pages.ts";
import type { Event } from "./events.ts";

type Attached = typeof File.Type;

/** What the model is given of each file it can see, by hash: its bytes, or a page of its text. */
export type Loaded = ReadonlyMap<string, Uint8Array | Page>;

const megabytes = 1024 ** 2;
const images = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const text =
  /^(text\/.+|application\/(json|xml|javascript|x-yaml|yaml|toml|sql|x-sh|octet-stream)|application\/.+\+(json|xml))$/;

/**
 * How the model sees a file: itself, as an image or a document, a page of its text, or only its
 * name. The limits are about the strictest of the providers'.
 */
export const shownAs = ({ mediaType, size }: Attached) =>
  images.has(mediaType)
    ? size <= 5 * megabytes
      ? "whole"
      : "named"
    : mediaType === "application/pdf"
      ? size <= 30 * megabytes
        ? "whole"
        : "named"
      : text.test(mediaType)
        ? "page"
        : "named";

const join = (chunks: ReadonlyArray<Uint8Array>) => {
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let at = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }

  return bytes;
};

/**
 * What the files in `events`, those the prompt keeps, show the model. A file that can't be read is
 * only named.
 */
export const loadFiles = Effect.fn("thread.loadFiles")(function* (events: ReadonlyArray<Event>) {
  const store = yield* FileStore;
  const files = new Map(
    events.flatMap((event) =>
      event.type === "input"
        ? event.data.content.flatMap((part) => (part.type === "file" ? [[part.hash, part]] : []))
        : [],
    ),
  );
  const loaded = new Map<string, Uint8Array | Page>();

  yield* Effect.forEach(
    files.values(),
    (file) =>
      Effect.gen(function* () {
        switch (shownAs(file)) {
          case "whole": {
            loaded.set(file.hash, join(yield* Stream.runCollect(store.get(file.hash))));
            break;
          }
          case "page": {
            const page = yield* readPage(Stream.decodeText(store.get(file.hash)), {});

            // Not text after all.
            if (!page.lines.some((line) => line.includes("\u0000"))) {
              loaded.set(file.hash, page);
            }
            break;
          }
        }
      }).pipe(
        Effect.catchTag("FileError", (error) =>
          Effect.logWarning("Couldn't read an attached file", { hash: file.hash, error }),
        ),
      ),
    { concurrency: 4, discard: true },
  );

  return loaded;
});
