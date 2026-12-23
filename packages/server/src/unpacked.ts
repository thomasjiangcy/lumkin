import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import * as sea from "node:sea";

import { Effect } from "effect";

import { dataDirectory } from "#data-directory.ts";
import { version } from "#version.ts";

export const runtime = Effect.map(dataDirectory, (data) => join(resolve(data), "runtime"));

export const unpacked = async (directory: string, name: string) => {
  const folder = join(directory, name, version);
  const done = join(folder, "unpacked");

  await access(done).catch(async () => {
    for (const key of sea.getAssetKeys().filter((asset) => asset.startsWith(`${name}/`))) {
      const file = join(folder, key.slice(name.length + 1));
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, new Uint8Array(sea.getRawAsset(key)), { mode: 0o755 });
    }
    await writeFile(done, "");
  });

  return folder;
};
