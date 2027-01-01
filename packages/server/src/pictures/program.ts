import { Effect, Option } from "effect";

import { mediaTypeOf } from "#files/media-type.ts";
import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { pixelsIn } from "./heic.ts";
import { loadSharp } from "./sharp.ts";

export type Start = { readonly directory: string };

export type Ask = { readonly picture: Uint8Array; readonly longestSide: number };

export type Shrunk = {
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
};

export type Answer =
  | { readonly type: "shrunk"; readonly shrunk: Shrunk }
  | { readonly type: "unreadable"; readonly why: string };

const mostMemory = 1_000_000_000;
const quality = 85;

export const answer = answerParent<Start, Ask, Answer>(async ({ directory }) => {
  await killWhenOverOrAlone(mostMemory);
  const sharp = await loadSharp(directory, [
    "VipsForeignLoadJpeg",
    "VipsForeignLoadPng",
    "VipsForeignLoadWebp",
    "VipsForeignLoadNsgif",
  ]);

  const open = async (picture: Uint8Array) => {
    if (Option.contains(mediaTypeOf(picture), "image/heic")) {
      const { data, width, height } = await pixelsIn(picture);

      return { opened: sharp(data, { raw: { width, height, channels: 4 } }), width, height };
    }
    const opened = sharp(picture).autoOrient();

    return { opened, ...(await opened.metadata()).autoOrient };
  };
  const shrink = async ({ picture, longestSide }: Ask): Promise<Shrunk> => {
    const { opened, width, height } = await open(picture);
    const jpeg = await opened
      .resize({ width: longestSide, height: longestSide, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "white" })
      .jpeg({ quality })
      .toBuffer();

    return { jpeg, width, height };
  };

  return (ask) =>
    Effect.promise(() =>
      shrink(ask).then(
        (shrunk): Answer => ({ type: "shrunk", shrunk }),
        (error: unknown): Answer => ({ type: "unreadable", why: String(error) }),
      ),
    );
});
