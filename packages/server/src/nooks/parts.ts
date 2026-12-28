import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect } from "effect";

export const part = (name: string) =>
  Effect.promise(async () =>
    sea.isSea()
      ? Buffer.from(sea.getRawAsset(`nook/${name}`))
      : await readFile(join(import.meta.dirname, "../../../nook/dist", name)),
  );
