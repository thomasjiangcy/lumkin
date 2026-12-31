import { createRequire } from "node:module";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect, Option } from "effect";
import type Sharp from "sharp";

import { mediaTypeOf } from "#files/media-type.ts";
import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { unpacked } from "#unpacked.ts";
import { pixelsIn } from "./heic.ts";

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

const loadSharp = async (directory: string): Promise<typeof Sharp> =>
  sea.isSea()
    ? createRequire(join(await unpacked(directory, "sharp"), "package.json"))(
        "./node_modules/sharp/dist/index.cjs",
      )
    : (await import("sharp")).default;

export const answer = answerParent<Start, Ask, Answer>(async ({ directory }) => {
  await killWhenOverOrAlone(mostMemory);
  const sharp = await loadSharp(directory);

  sharp.cache(false);
  sharp.concurrency(1);
  sharp.block({ operation: ["VipsForeignLoad"] });
  sharp.unblock({
    operation: [
      "VipsForeignLoadJpeg",
      "VipsForeignLoadPng",
      "VipsForeignLoadWebp",
      "VipsForeignLoadNsgif",
    ],
  });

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
