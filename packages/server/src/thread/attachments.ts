import { Effect, Stream } from "effect";

import type { StoredFile } from "@lumkin/api/content.ts";
import { shrink } from "#pictures/shrinking.ts";
import { Environments } from "#environment/environments.ts";
import { largeFile } from "#files/sources.ts";
import { FileStore } from "#files/store.ts";
import { workspacePath } from "#files/workspace-path.ts";
import { type Page, readPage } from "#tools/pages.ts";
import type { Event } from "./events.ts";

export type Attached = typeof StoredFile.Type;

export type Shrunk = { readonly jpeg: Uint8Array };

type Contents = Uint8Array | Shrunk | Page | "named" | "unopened";

export type Loaded = ReadonlyMap<string, Contents>;

const megabytes = 1024 ** 2;
const largestWholeImage = 5 * megabytes;
const longestSide = 2048;
const seen = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const images = new Set([...seen, "image/heic", "image/heif"]);
const text =
  /^(text\/.+|application\/(json|xml|javascript|x-yaml|yaml|toml|sql|x-sh|octet-stream)|application\/.+\+(json|xml))$/;

export const largestShown = (mediaType: string) =>
  images.has(mediaType)
    ? 50 * megabytes
    : mediaType === "application/pdf"
      ? 30 * megabytes
      : undefined;

export const shownAs = ({ mediaType, size, origin }: Attached) => {
  if (origin !== undefined && size > largeFile) {
    return "named";
  }
  const largest = largestShown(mediaType);

  return largest !== undefined
    ? size > largest
      ? "named"
      : images.has(mediaType) && (size > largestWholeImage || !seen.has(mediaType))
        ? "shrunk"
        : "whole"
    : text.test(mediaType)
      ? "page"
      : "named";
};

export const filesIn = (events: ReadonlyArray<Event>, types: ReadonlyArray<Event["type"]>) =>
  new Map(
    events.flatMap((event) =>
      (event.type === "input" || event.type === "tool-finished") && types.includes(event.type)
        ? event.data.content.flatMap((part) =>
            part.type === "file" && "hash" in part ? [[part.hash, part] as const] : [],
          )
        : [],
    ),
  );

export const copyAttachments = Effect.fn("thread.copyAttachments")(function* (
  threadId: string,
  events: ReadonlyArray<Event>,
) {
  const files = filesIn(events, ["input"]);

  if (files.size === 0) {
    return;
  }

  const environment = yield* Effect.flatMap(Environments, ({ forThread }) => forThread(threadId));
  const store = yield* FileStore;

  yield* Effect.forEach(
    files.values(),
    (file) =>
      environment.writeFile(workspacePath(file), store.get(file.hash)).pipe(
        Effect.catchTag("FileError", (error) =>
          Effect.logWarning("Couldn't copy an attached file to the workspace", {
            hash: file.hash,
            error,
          }),
        ),
      ),
    { concurrency: 4, discard: true },
  );
});

export const join = (chunks: ReadonlyArray<Uint8Array>) => {
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let at = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }

  return bytes;
};

export const loadFiles = Effect.fn("thread.loadFiles")(function* (
  events: ReadonlyArray<Event>,
  before: Loaded = new Map(),
  unopened: ReadonlyArray<string> = [],
) {
  const store = yield* FileStore;
  const files = filesIn(events, ["input", "tool-finished"]);
  const loaded = new Map<string, Contents>(unopened.map((hash) => [hash, "unopened"]));

  yield* Effect.forEach(
    files.values(),
    (file) =>
      Effect.gen(function* () {
        const known = before.get(file.hash);

        if (loaded.has(file.hash)) {
          return;
        }
        if (known !== undefined && known !== "unopened") {
          loaded.set(file.hash, known);
          return;
        }
        switch (shownAs(file)) {
          case "whole": {
            loaded.set(file.hash, join(yield* Stream.runCollect(store.get(file.hash))));
            break;
          }
          case "shrunk": {
            const picture = join(yield* Stream.runCollect(store.get(file.hash)));

            loaded.set(
              file.hash,
              yield* shrink(picture, longestSide).pipe(
                Effect.map(({ jpeg }) => ({ jpeg })),
                Effect.catch(({ message }) =>
                  Effect.as(
                    Effect.logWarning("Couldn't shrink a picture", { hash: file.hash, message }),
                    "named" as const,
                  ),
                ),
              ),
            );
            break;
          }
          case "page": {
            const page = yield* readPage(Stream.decodeText(store.get(file.hash)), {});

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
