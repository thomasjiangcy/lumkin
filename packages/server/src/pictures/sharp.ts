import { createRequire } from "node:module";
import { join } from "node:path";
import * as sea from "node:sea";

import type Sharp from "sharp";

import { unpacked } from "#unpacked.ts";

export const loadSharp = async (directory: string, reads: Array<string>): Promise<typeof Sharp> => {
  const sharp: typeof Sharp = sea.isSea()
    ? createRequire(join(await unpacked(directory, "sharp"), "package.json"))(
        "./node_modules/sharp/dist/index.cjs",
      )
    : (await import("sharp")).default;

  sharp.cache(false);
  sharp.concurrency(1);
  sharp.block({ operation: ["VipsForeignLoad"] });
  sharp.unblock({ operation: reads });

  return sharp;
};
