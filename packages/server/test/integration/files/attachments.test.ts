import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Stream } from "effect";
import sharp from "sharp";

import { FileStore } from "#files/store.ts";
import * as LocalFiles from "#files/local.ts";
import { Environments } from "#environment/environments.ts";
import { localIn } from "../local-workspaces.ts";
import { workspacePath } from "#files/workspace-path.ts";
import { copyAttachments, loadFiles } from "#thread/attachments.ts";
import type { Event } from "#thread/events.ts";
import { threadFor } from "#external/threads.ts";
import { main, NewDatabase, owner } from "../new-database.ts";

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
  id: "event",
  seq: 1,
  threadId: main,
  createdAt: 0,
  type: "input",
  data: {
    queueId: "queued",
    authorId: owner,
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
    expect(loaded.get(huge.hash)).toBe("named");
    expect([...loaded.keys()].toSorted()).toEqual(
      [huge.hash, long.hash, notes.hash, picture.hash].toSorted(),
    );
  }).pipe(Effect.provide(Local)),
);

const [width, height] = [2400, 1200];

const grainy = (format: "jpeg" | "png" | "tiff", options: object, orientation = 1) =>
  Effect.promise(() =>
    sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } })
      .withMetadata({ orientation })
      .toFormat(format, options)
      .toBuffer(),
  );

it.live("shows a large picture smaller and upright, and only the kinds a model can see", () =>
  Effect.gen(function* () {
    const sideways = yield* put(
      yield* grainy("jpeg", { quality: 100, chromaSubsampling: "4:4:4" }, 6),
    );
    const drawing = yield* put(yield* grainy("png", { compressionLevel: 0 }));
    const scan = yield* put(yield* grainy("tiff", { compression: "none" }));
    const pictures = [
      { ...sideways, mediaType: "image/jpeg" },
      { ...drawing, mediaType: "image/png" },
    ];
    const event = sent([...pictures, { ...scan, mediaType: "image/png" }]);
    const loaded = yield* loadFiles([event]);
    const sizes = yield* Effect.forEach(pictures, ({ hash }) =>
      Effect.promise(async () => {
        const shrunk = loaded.get(hash);
        const jpeg = typeof shrunk === "object" && "jpeg" in shrunk ? shrunk.jpeg : undefined;
        const { format, width, height } = await sharp(jpeg).metadata();

        expect(jpeg?.length).toBeLessThan(5 * 1024 ** 2);
        return [format, width, height];
      }),
    );

    expect([...pictures, scan].every(({ size }) => size > 5 * 1024 ** 2)).toBe(true);
    expect(sizes).toEqual([
      ["jpeg", 1024, 2048],
      ["jpeg", 2048, 1024],
    ]);
    expect(loaded.get(scan.hash)).toBe("named");
    expect((yield* loadFiles([event], loaded)).get(sideways.hash)).toBe(loaded.get(sideways.hash));
  }).pipe(Effect.provide(Local)),
);

it.live("shows a HEIC photo as a JPEG, with its tiles joined and upright", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const photo = yield* fs.readFile(
      fileURLToPath(new URL("../../pictures/quarters-sideways.heic", import.meta.url)),
    );
    const whole = yield* put(photo);
    const torn = yield* put(photo.subarray(0, 1000));
    const loaded = yield* loadFiles([
      sent([whole, torn].map((file) => ({ ...file, mediaType: "image/heic" }))),
    ]);
    const shrunk = loaded.get(whole.hash);
    const jpeg = typeof shrunk === "object" && "jpeg" in shrunk ? shrunk.jpeg : undefined;
    const corners = yield* Effect.promise(async () => {
      const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
      const at = (x: number, y: number) =>
        [...data.subarray((y * info.width + x) * 3).subarray(0, 3)].map((part) => part > 127);

      expect([info.width, info.height]).toEqual([800, 1200]);
      return [at(100, 100), at(700, 100), at(100, 1100), at(700, 1100)];
    });
    const [blue, red] = [
      [false, false, true],
      [true, false, false],
    ];

    expect(corners).toEqual([blue, red, [true, true, true], [false, true, false]]);
    expect(loaded.get(torn.hash)).toBe("named");
  }).pipe(Effect.provide([Local, NodeServices.layer])),
);

it.live("copies the files a message has into the thread's workspace, under their hash", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const notes = yield* put(encode("# Trip\nBook seats."));
    const sneaky = yield* put(encode("not outside"));
    const unnamed = yield* put(encode("no name"));
    const files = [
      { ...notes, mediaType: "text/markdown", name: "notes.md" },
      { ...sneaky, mediaType: "text/plain", name: "../../escape.txt" },
      { ...unnamed, mediaType: "text/plain" },
    ];

    yield* copyAttachments(main, [sent(files)]).pipe(Effect.provide(localIn(folder)));

    expect(files.map(workspacePath)).toEqual([
      `attachments/${notes.hash.slice(0, 8)}/notes.md`,
      `attachments/${sneaky.hash.slice(0, 8)}/.._.._escape.txt`,
      `attachments/${unnamed.hash.slice(0, 8)}/file`,
    ]);
    expect(
      yield* Effect.forEach(files, (file) =>
        fs.readFileString(`${folder}/workspace/${workspacePath(file)}`),
      ),
    ).toEqual(["# Trip\nBook seats.", "not outside", "no name"]);
  }).pipe(Effect.scoped, Effect.provide([Local, NodeServices.layer, NewDatabase])),
);

it.live("keeps the files sent in each group in that group's own folder", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const climbing = yield* threadFor("telegram", "-100", "shared");
    const family = yield* threadFor("telegram", "-200", "shared");
    const own = yield* threadFor("telegram", "42", "private");
    const copy = Effect.fnUntraced(function* (threadId: string, name: string) {
      const file = { ...(yield* put(encode(name))), mediaType: "text/plain", name };

      yield* copyAttachments(threadId, [sent([file])]);

      return workspacePath(file);
    });

    yield* Effect.gen(function* () {
      const paths = [
        yield* copy(own.threadId, "own.txt"),
        yield* copy(climbing.threadId, "climbing.txt"),
        yield* copy(family.threadId, "family.txt"),
      ];
      const folders = yield* Effect.forEach([own, climbing, family], ({ threadId }) =>
        Effect.flatMap(Environments, ({ forThread }) =>
          Effect.map(forThread(threadId), ({ cwd }) => cwd),
        ),
      );
      const found = yield* Effect.forEach(folders, (cwd) =>
        Effect.forEach(paths, (path) => fs.exists(`${cwd}/${path}`)),
      );

      expect(found).toEqual([
        [true, false, false],
        [false, true, false],
        [false, false, true],
      ]);
    }).pipe(Effect.provide(localIn(folder)));
  }).pipe(Effect.scoped, Effect.provide([Local, NodeServices.layer, NewDatabase])),
);
