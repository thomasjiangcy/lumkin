import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Stream } from "effect";

import { FileStore } from "#files/store.ts";
import { layer } from "#files/local.ts";
import { loadFiles } from "#thread/attachments.ts";
import type { Event } from "#thread/events.ts";

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return layer(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const put = (bytes: Uint8Array) =>
  Effect.gen(function* () {
    const store = yield* FileStore;

    return yield* store.put(Stream.make(bytes));
  });

const encode = (text: string) => new TextEncoder().encode(text);

const sent = (files: ReadonlyArray<{ hash: string; mediaType: string; size: number }>): Event => ({
  id: 1,
  threadId: 1,
  createdAt: 0,
  type: "input",
  data: {
    queueId: 1,
    receivedAt: 0,
    content: files.map((file) => ({ type: "file", ...file })),
  },
});

it.live("loads pictures whole and a page of text, and only names the rest", () =>
  Effect.gen(function* () {
    const picture = yield* put(encode("a picture"));
    const notes = yield* put(encode("# Trip\nBook seats."));
    const long = yield* put(
      encode(Array.from({ length: 1500 }, (_, line) => `${line}`).join("\n")),
    );
    const binary = yield* put(encode("PK\u0000\u0003"));
    const huge = yield* put(new Uint8Array(5 * 1024 ** 2 + 1));
    const archive = yield* put(encode("an archive"));

    const loaded = yield* loadFiles([
      sent([
        { ...picture, mediaType: "image/png" },
        { ...notes, mediaType: "text/markdown" },
        { ...long, mediaType: "text/csv" },
        { ...binary, mediaType: "application/octet-stream" },
        { ...huge, mediaType: "image/jpeg" },
        { ...picture, hash: "never-kept", mediaType: "image/png" },
        { ...archive, mediaType: "application/zip" },
      ]),
    ]);

    expect(loaded.get(picture.hash)).toEqual(encode("a picture"));
    expect(loaded.get(notes.hash)).toEqual({ lines: ["# Trip", "Book seats."], next: undefined });
    expect(loaded.get(long.hash)).toMatchObject({ next: 1001 });
    expect([...loaded.keys()].toSorted()).toEqual([long.hash, notes.hash, picture.hash].toSorted());
  }).pipe(Effect.provide(Local)),
);
