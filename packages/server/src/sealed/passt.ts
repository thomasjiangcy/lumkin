import { join } from "node:path";
import * as sea from "node:sea";
import { fileURLToPath } from "node:url";

import { unpacked } from "#unpacked.ts";

export const passtIn = async (directory: string) => {
  if (sea.isSea()) {
    const shipped = await unpacked(directory, "passt");

    return { passt: join(shipped, "passt"), pasta: join(shipped, "pasta") };
  }

  const folder = fileURLToPath(new URL("./passt", import.meta.url));
  const system = `linux-${process.arch}`;

  return { passt: join(folder, `passt-${system}`), pasta: join(folder, `pasta-${system}`) };
};
