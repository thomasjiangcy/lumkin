import { readFile } from "node:fs/promises";

import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { chromium } from "playwright-core";

import { openVideo } from "#video/pictures.ts";

const open = async (name: string) => {
  const bytes = await readFile(new URL(`../videos/${name}`, import.meta.url));

  return openVideo(bytes.length, (from, size) =>
    Promise.resolve(bytes.subarray(from, from + size)),
  );
};

const Seen = Schema.Array(
  Schema.Struct({
    size: Schema.Array(Schema.Int),
    frame: Schema.Int,
    above: Schema.Array(Schema.Int),
    below: Schema.Array(Schema.Int),
  }),
);

const readBlocks = `async (picture) => {
  const image = new Image();
  image.src = "data:image/jpeg;base64," + picture;
  await image.decode();
  const { width, height } = image;
  const context = new OffscreenCanvas(width, height).getContext("2d");
  context.drawImage(image, 0, 0);
  const at = (along, across) => {
    const [x, y] = width > height ? [along, across] : [1 - across, along];
    return [...context.getImageData(x * width, y * height, 1, 1).data.slice(0, 3)];
  };
  const bits = Array.from({ length: 8 }, (_, bit) => (at((bit + 0.5) / 8, 0.5)[1] > 80 ? 2 ** bit : 0));
  return {
    size: [width, height],
    frame: bits.reduce((sum, bit) => sum + bit, 0),
    above: at(0.5, 0.2),
    below: at(0.5, 0.8),
  };
}`;

const wanted = [0, 7, 8, 24, 25, 26, 59, 58, 3, 40];

it.live.each([
  { name: "counting.mp4", width: 640, height: 360 },
  { name: "counting-hdr-sideways.mov", width: 360, height: 640 },
])(
  "takes the exact frame it's asked for, the right way up and in the right colors: $name",
  (video) =>
    Effect.gen(function* () {
      const browser = yield* Effect.acquireRelease(
        Effect.promise(() => chromium.launch()),
        (browser) => Effect.promise(() => browser.close()),
      );
      const page = yield* Effect.promise(() => browser.newPage());
      const taken = yield* Effect.promise(async () => {
        const { width, height, frameAt, draw } = await open(video.name);
        expect({ width, height }).toEqual({ width: video.width, height: video.height });
        const pictures: Array<string> = [];

        for (const frame of wanted) {
          expect(await frameAt(Number((frame / 30).toFixed(3)))).toBeCloseTo(frame / 30, 3);
          pictures.push(Buffer.from(draw(1024) ?? []).toString("base64"));
        }

        return pictures;
      });
      const seen = yield* Effect.promise(() =>
        page.evaluate(`Promise.all(${JSON.stringify(taken)}.map(${readBlocks}))`),
      ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Seen)));

      expect(seen.map(({ frame }) => frame)).toEqual(wanted);
      for (const { size, above, below } of seen) {
        const [red = 0, green = 0, blue = 0] = above;
        expect(size).toEqual([video.width, video.height]);
        expect(red).toBeGreaterThan(2 * Math.max(green, blue));
        expect(below[2]).toBeGreaterThan(1.5 * Math.max(below[0] ?? 0, below[1] ?? 0));
      }
    }).pipe(Effect.scoped),
);
