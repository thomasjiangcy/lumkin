import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Stream } from "effect";

import { FileStore } from "#files/store.ts";
import * as LocalFiles from "#files/local.ts";
import { localIn, none } from "#environment/environments.ts";
import { copyAttachments, loadFiles, workspacePath } from "#thread/attachments.ts";
import type { Event } from "#thread/events.ts";
import { threadFor } from "#external/threads.ts";
import { NewDatabase } from "../new-database.ts";

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalFiles.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

const put = (bytes: Uint8Array) =>
  Effect.gen(function* () {
    const store = yield* FileStore;

    return yield* store.put(Stream.make(bytes));
  });

const encode = (text: string) => new TextEncoder().encode(text);

const sent = (
  files: ReadonlyArray<{ hash: string; mediaType: string; size: number; name?: string }>,
): Event => ({
  id: 1,
  threadId: 1,
  createdAt: 0,
  type: "input",
  data: {
    queueId: 1,
    authorId: 1,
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

it.live("copies the files a message has into the thread's workspace, under their hash", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const workspace = yield* fs.makeTempDirectoryScoped();
    const notes = yield* put(encode("# Trip\nBook seats."));
    const sneaky = yield* put(encode("not outside"));
    const unnamed = yield* put(encode("no name"));
    const files = [
      { ...notes, mediaType: "text/markdown", name: "notes.md" },
      { ...sneaky, mediaType: "text/plain", name: "../../escape.txt" },
      { ...unnamed, mediaType: "text/plain" },
    ];

    yield* copyAttachments(1, [sent(files)]).pipe(Effect.provide(localIn(workspace)));

    expect(files.map(workspacePath)).toEqual([
      `attachments/${notes.hash.slice(0, 8)}/notes.md`,
      `attachments/${sneaky.hash.slice(0, 8)}/.._.._escape.txt`,
      `attachments/${unnamed.hash.slice(0, 8)}/file`,
    ]);
    expect(
      yield* Effect.forEach(files, (file) =>
        fs.readFileString(`${workspace}/${workspacePath(file)}`),
      ),
    ).toEqual(["# Trip\nBook seats.", "not outside", "no name"]);
    yield* copyAttachments(1, [sent(files)]).pipe(Effect.provide(none));
  }).pipe(Effect.scoped, Effect.provide([Local, NodeServices.layer, NewDatabase])),
);

it.live("keeps files sent in a group out of the owner's workspace", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const workspace = yield* fs.makeTempDirectoryScoped();
    const group = yield* threadFor("telegram", "-100", "shared");
    const own = yield* threadFor("telegram", "42", "private");
    const files = [{ ...(yield* put(encode("Hi."))), mediaType: "text/plain", name: "a.txt" }];
    const copied = fs.exists(`${workspace}/attachments`);

    yield* copyAttachments(group.threadId, [sent(files)]).pipe(Effect.provide(localIn(workspace)));
    expect(yield* copied).toBe(false);

    yield* copyAttachments(own.threadId, [sent(files)]).pipe(Effect.provide(localIn(workspace)));
    expect(yield* copied).toBe(true);
  }).pipe(Effect.scoped, Effect.provide([Local, NodeServices.layer, NewDatabase])),
);
