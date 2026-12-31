import { createRequire } from "node:module";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect } from "effect";
import type Sharp from "sharp";

import { answerParent } from "#programs.ts";
import { killWhenOverOrAlone } from "#query/sqlite-memory-workaround.ts";
import { unpacked } from "#unpacked.ts";

export type Start = { readonly directory: string };

export type Ask = { readonly picture: Uint8Array; readonly longestSide: number };

export type Answer =
  | { readonly type: "shrunk"; readonly jpeg: Uint8Array }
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

  return ({ picture, longestSide }) =>
    Effect.promise(() =>
      sharp(picture)
        .autoOrient()
        .resize({
          width: longestSide,
          height: longestSide,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "white" })
        .jpeg({ quality })
        .toBuffer()
        .then(
          (jpeg): Answer => ({ type: "shrunk", jpeg }),
          (error: unknown): Answer => ({ type: "unreadable", why: String(error) }),
        ),
    );
});
