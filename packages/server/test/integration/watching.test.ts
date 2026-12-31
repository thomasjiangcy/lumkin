import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Option, Stream } from "effect";
import sharp from "sharp";
import {
  ALL_FORMATS,
  BufferTarget,
  Conversion,
  FilePathSource,
  Input,
  MkvOutputFormat,
  Output,
} from "mediabunny";

import { layerAt } from "#environment/local.ts";
import * as LocalFiles from "#files/local.ts";
import { previewOf } from "#files/preview.ts";
import { FileStore } from "#files/store.ts";
import { join } from "#thread/attachments.ts";
import type { ToolResult } from "#tools/tool.ts";
import { watchVideo } from "#tools/watch-video.ts";
import { soundIn } from "#transcription/sound.ts";
import { NotTranscribed, type Transcribe, Transcription } from "#transcription/transcription.ts";
import { inNewDataDirectory, main, ServerDatabase } from "./new-database.ts";

const videos = fileURLToPath(new URL("../videos", import.meta.url));
const counting = "counting.mp4";
const silent = "counting-hdr-sideways.mov";

const here = (transcribe: Transcribe) =>
  Layer.mergeAll(
    inNewDataDirectory(Layer.mergeAll(ServerDatabase, LocalFiles.layer)),
    layerAt(videos),
    Layer.succeed(Transcription, { transcribe }),
  ).pipe(Layer.provideMerge(NodeServices.layer));

const lengthHeard: Transcribe = (recording, part) =>
  soundIn(recording).pipe(
    Effect.map((sound) =>
      part === undefined
        ? `All ${sound?.seconds.toFixed(1)} seconds`
        : `${part.start} to ${part.end.toFixed(1)} of ${sound?.seconds.toFixed(1)} seconds`,
    ),
    Effect.scoped,
    Effect.orDie,
  );

const neverSaysItsLength = Effect.fnUntraced(function* (path: string) {
  const input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(path) });
  const target = new BufferTarget();
  const output = new Output({ format: new MkvOutputFormat({ appendOnly: true }), target });

  yield* Effect.promise(async () => {
    const conversion = await Conversion.init({ input, output, copy: { mode: "forced" } });
    await conversion.execute();
  });
  const file = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.tap(fs.makeTempFileScoped({ suffix: ".mkv" }), (copy) =>
      fs.writeFile(copy, new Uint8Array(target.buffer ?? new ArrayBuffer())),
    ),
  );

  return file;
});

type Arguments = Parameters<typeof watchVideo.run>[0];

const partsOf = (result: ToolResult) => ("content" in result ? result.content : result);
const watch = (args: Arguments) =>
  Effect.map(watchVideo.run(args, { threadId: main, callId: "call_0" }), partsOf);
const wordsOf = (parts: ReturnType<typeof partsOf>) =>
  parts.map((part) => (part.type === "text" ? part.text : "[picture]"));
const refusal = (args: Arguments) => Effect.map(Effect.flip(watch(args)), String);

it.live("shows a video as pictures across it with their times, and what's said in it", () =>
  Effect.gen(function* () {
    const parts = yield* watch({ path: counting, pictures: 4 });

    expect(wordsOf(parts)).toEqual([
      `${counting} is a video, 2.000 seconds long, 640×360. This is 0.000 to 2.000, with each picture after its time:`,
      "0.233",
      "[picture]",
      "0.733",
      "[picture]",
      "1.233",
      "[picture]",
      "1.733",
      "[picture]",
      "What's said in this part, transcribed automatically:\nAll 2.0 seconds",
    ]);

    const store = yield* FileStore;
    for (const part of parts) {
      if (part.type === "file" && "hash" in part) {
        const jpeg = join(yield* Stream.runCollect(store.get(part.hash)));

        expect(part.mediaType).toBe("image/jpeg");
        expect([...jpeg.subarray(0, 3), ...jpeg.subarray(-2)]).toEqual([
          0xff, 0xd8, 0xff, 0xff, 0xd9,
        ]);
      }
    }
  }).pipe(Effect.provide(here(lengthHeard))),
);

it.live("looks closer at one part, down to each frame, and only listens to that part", () =>
  Effect.gen(function* () {
    const times = (args: Arguments) =>
      Effect.map(watch(args), (parts) =>
        wordsOf(parts).filter((words) => /^\d+\.\d{3}$/.test(words)),
      );

    expect(yield* times({ path: counting, start: 0.9, end: 1.1, pictures: 20 })).toEqual([
      "0.900",
      "0.933",
      "0.967",
      "1.000",
      "1.033",
      "1.067",
    ]);
    expect(yield* times({ path: counting, start: 0.933, end: 0.934 })).toEqual(["0.933"]);
    expect(yield* times({ path: counting, end: 99, pictures: 1 })).toEqual(["1.000"]);
    expect(yield* times({ path: counting })).toHaveLength(10);

    const last = yield* watch({ path: counting, start: 0, end: 1.95, pictures: 1 });
    expect(wordsOf(last).at(-1)).toBe("This part is too short to transcribe.");
    expect(wordsOf(yield* watch({ path: silent, pictures: 1 })).at(-1)).toBe(
      "There's no sound in it.",
    );
  }).pipe(Effect.provide(here(lengthHeard))),
);

it.live("finds the end of a video that never says how long it is", () =>
  Effect.gen(function* () {
    const path = yield* neverSaysItsLength(`${videos}/${counting}`);

    expect(wordsOf(yield* watch({ path, pictures: 2 }))).toEqual([
      `${path} is a video, 2.000 seconds long, 640×360. This is 0.000 to 2.000, with each picture after its time:`,
      "0.500",
      "[picture]",
      "1.500",
      "[picture]",
      "What's said in this part, transcribed automatically:\nAll 2.0 seconds",
    ]);
  }).pipe(Effect.scoped, Effect.provide(here(lengthHeard))),
);

it.live("still shows the pictures when nothing can listen, and says why", () =>
  Effect.gen(function* () {
    const parts = yield* watch({ path: counting, pictures: 1 });

    expect(wordsOf(parts).slice(1)).toEqual([
      "1.000",
      "[picture]",
      expect.stringContaining("transcribing audio isn't set up"),
    ]);
  }).pipe(Effect.provide(here(() => Effect.fail(new NotTranscribed({ why: "not-connected" }))))),
);

it.live("says why it can't show something", () =>
  Effect.gen(function* () {
    expect(yield* refusal({ path: "missing.mov" })).toContain("missing.mov doesn't exist.");
    expect(yield* refusal({ path: fileURLToPath(import.meta.url) })).toContain(
      "can't be opened as a video.",
    );
    expect(
      yield* refusal({
        path: fileURLToPath(new URL("../../src/transcription/tones/tone.m4a", import.meta.url)),
      }),
    ).toContain("has no picture in it, only sound.");
    expect(yield* refusal({ path: counting, start: 1, end: 1 })).toContain(
      "The end has to be after the start.",
    );
    expect(yield* refusal({ path: counting, start: 2 })).toContain("The start is after that.");
  }).pipe(Effect.provide(here(lengthHeard))),
);

it.live("makes a small preview of a photo or a video, and none of anything else", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const store = yield* FileStore;
    const video = yield* store.put(fs.stream(`${videos}/${silent}`));
    const words = yield* store.put(Stream.make(Buffer.from("Not a video")));

    const jpeg = [0xff, 0xd8, 0xff];
    const film = Option.getOrThrow(yield* previewOf({ ...video, mediaType: "video/quicktime" }));
    expect([...film.jpeg.subarray(0, 3)]).toEqual(jpeg);
    expect(film.jpeg.length).toBeLessThan(10_000);

    const sideways = yield* store.put(
      Stream.fromEffect(
        Effect.promise(() =>
          sharp({ create: { width: 900, height: 600, channels: 3, background: "teal" } })
            .withMetadata({ orientation: 6 })
            .jpeg()
            .toBuffer(),
        ),
      ),
    );
    const photo = Option.getOrThrow(yield* previewOf({ ...sideways, mediaType: "image/jpeg" }));
    expect(photo).toMatchObject({ width: 600, height: 900 });
    expect([...photo.jpeg.subarray(0, 3)]).toEqual(jpeg);
    expect(photo.jpeg.length).toBeLessThan(10_000);
    expect(yield* previewOf({ ...words, mediaType: "image/png" })).toEqual(Option.none());
    expect(yield* previewOf({ ...words, mediaType: "video/mp4" })).toEqual(Option.none());
    expect(yield* previewOf({ ...video, mediaType: "text/plain" })).toEqual(Option.none());
  }).pipe(Effect.provide(here(lengthHeard))),
);
