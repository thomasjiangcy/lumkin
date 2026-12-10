import { Effect, Option, Stream } from "effect";

import type { File } from "@lumkin/api/content.ts";
import { Environments } from "#environment/environments.ts";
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
 * The most a file of this type can be for the model to be shown it whole, as an image or a
 * document. None, if it can't be. The limits are about the strictest of the providers'.
 */
export const largestShown = (mediaType: string) =>
  images.has(mediaType)
    ? 5 * megabytes
    : mediaType === "application/pdf"
      ? 30 * megabytes
      : undefined;

/** How the model sees a file: itself, as an image or a document, a page of its text, or only its name. */
export const shownAs = ({ mediaType, size }: Attached) => {
  const largest = largestShown(mediaType);

  return largest !== undefined
    ? size <= largest
      ? "whole"
      : "named"
    : text.test(mediaType)
      ? "page"
      : "named";
};

/**
 * Where a file is copied in the thread's workspace, by its hash and name, so the same file is
 * always in the same place and the prompt can say where without looking.
 */
export const workspacePath = ({
  hash,
  name,
}: {
  readonly hash: string;
  readonly name?: string;
}) => {
  const safe = Array.from(name ?? "", (character) =>
    character < " " || character === "/" || character === "\\" ? "_" : character,
  ).join("");

  return `attachments/${hash.slice(0, 8)}/${safe === "" || safe === "." || safe === ".." ? "file" : safe}`;
};

const filesIn = (events: ReadonlyArray<Event>, types: ReadonlyArray<Event["type"]>) =>
  new Map(
    events.flatMap((event) =>
      (event.type === "input" || event.type === "tool-finished") && types.includes(event.type)
        ? event.data.content.flatMap((part) => (part.type === "file" ? [[part.hash, part]] : []))
        : [],
    ),
  );

/**
 * Copies the files in `events` into the thread's workspace, if it has one, for its tools to use. A
 * file that can't be copied is left out.
 */
export const copyAttachments = Effect.fn("thread.copyAttachments")(function* (
  threadId: number,
  events: ReadonlyArray<Event>,
) {
  const environment = yield* Effect.flatMap(Environments, ({ forThread }) => forThread(threadId));
  const files = filesIn(events, ["input"]);

  if (Option.isNone(environment) || files.size === 0) {
    return;
  }

  const store = yield* FileStore;

  yield* Effect.forEach(
    files.values(),
    (file) =>
      environment.value.writeFile(workspacePath(file), store.get(file.hash)).pipe(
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
 * What the files in `events`, those the prompt keeps, show the model: the owner's and those tools
 * gave. A file that can't be read is only named.
 */
export const loadFiles = Effect.fn("thread.loadFiles")(function* (events: ReadonlyArray<Event>) {
  const store = yield* FileStore;
  const files = filesIn(events, ["input", "tool-finished"]);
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
