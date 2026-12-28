import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

import { openPromise } from "yauzl";

export const unzip = async (archive: string, folder: string, signal: AbortSignal) => {
  const zip = await openPromise(archive, { lazyEntries: true });

  await mkdir(folder, { recursive: true });
  for await (const entry of zip.eachEntry()) {
    if (entry.fileName.endsWith("/")) {
      continue;
    }
    const file = join(folder, entry.fileName);
    const mode = (entry.externalFileAttributes >>> 16) & 0o777;

    await mkdir(dirname(file), { recursive: true });
    await pipeline(
      await zip.openReadStreamPromise(entry),
      createWriteStream(file, { mode: mode || 0o644 }),
      { signal },
    );
  }
};
