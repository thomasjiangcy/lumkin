import { Effect } from "effect";

import { clothesSpace, flameBody, flameEyes } from "@lumkin/api/flame.ts";
import { loadSharp } from "#pictures/sharp.ts";
import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { problemsWith, type Seen, side } from "./checking.ts";
import { type Drawing, shapesIn } from "./drawing.ts";

export type Start = { readonly directory: string };

export type Ask = { readonly drawings: ReadonlyArray<Drawing> };

export type Layers = {
  readonly behind: Uint8Array | null;
  readonly markings: Uint8Array | null;
  readonly front: Uint8Array | null;
};

export type Answer =
  | { readonly type: "dressed"; readonly layers: Layers }
  | { readonly type: "refused"; readonly problems: ReadonlyArray<string> };

const mostMemory = 1_000_000_000;
const pictureSide = 480;

type Space = { readonly from: number; readonly size: number };

const around: Space = { from: clothesSpace.from - 16, size: clothesSpace.size * 2 };

const drawn = (shapes: string, size: number, space: Space = clothesSpace) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${space.from} ${space.from} ${space.size} ${space.size}" width="${size}" height="${size}">${shapes}</svg>`,
  );

export const answer = answerParent<Start, Ask, Answer>(async ({ directory }) => {
  await killWhenOverOrAlone(mostMemory);
  const sharp = await loadSharp(directory, ["VipsForeignLoadSvg"]);

  const pixels = async (svg: Buffer) =>
    new Uint8Array(await sharp(svg).ensureAlpha().raw().toBuffer());

  const see = async (drawing: Drawing): Promise<Seen | string> => {
    const read = shapesIn(drawing);

    if ("problem" in read) {
      return read.problem;
    }

    return await Promise.all([
      pixels(drawn(read.shapes, side)),
      pixels(drawn(read.shapes, side, around)),
    ]).then(
      ([inside, whole]) => ({ ...drawing, shapes: read.shapes, inside, whole }),
      (error: unknown) => `${drawing.name}: the SVG can't be read. ${String(error).slice(0, 200)}`,
    );
  };

  const layer = async (seen: ReadonlyArray<Seen>) => {
    if (seen.length === 0) {
      return null;
    }
    const raw = { width: pictureSide, height: pictureSide, channels: 4 } as const;
    const pictures = await Promise.all(
      seen.map(async ({ shapes }) => ({
        input: Buffer.from(await pixels(drawn(shapes, pictureSide))),
        raw,
      })),
    );

    return new Uint8Array(
      await sharp({ create: { ...raw, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite(pictures)
        .png({ palette: true, quality: 90 })
        .toBuffer(),
    );
  };

  const dress = async ({ drawings }: Ask): Promise<Answer> => {
    const looked = await Promise.all(drawings.map(see));
    const unread = looked.filter((each) => typeof each === "string");

    if (unread.length > 0) {
      return { type: "refused", problems: unread };
    }
    const seen = looked.filter((each) => typeof each !== "string");
    const [body, eyes] = await Promise.all(
      [flameBody, flameEyes].map((d) => pixels(drawn(`<path d="${d}"/>`, side))),
    );
    const problems = problemsWith(seen, { body: body!, eyes: eyes! });

    if (problems.length > 0) {
      return { type: "refused", problems };
    }
    const at = (wanted: (place: Drawing["place"]) => boolean) =>
      layer(seen.filter(({ place }) => wanted(place)));
    const [behind, markings, front] = await Promise.all([
      at((place) => place === "behind"),
      at((place) => place === "markings"),
      at((place) => place !== "behind" && place !== "markings"),
    ]);

    return { type: "dressed", layers: { behind, markings, front } };
  };

  return (ask) => Effect.promise(() => dress(ask));
});
