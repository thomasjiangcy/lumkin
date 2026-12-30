import { accessSync, copyFileSync, mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";

import { resticVersion } from "#backups/restic.ts";

export const restic = (() => {
  const found = (process.env["PATH"] ?? "")
    .split(delimiter)
    .map((folder) => join(folder, "restic"))
    .find((file) => {
      try {
        accessSync(file);
        return true;
      } catch {
        return false;
      }
    });

  if (found === undefined) {
    throw new Error("restic isn't installed. Run mise install.");
  }

  return found;
})();

export const alreadyDownloaded = (data: string) => {
  const folder = join(data, "runtime/restic", resticVersion);

  mkdirSync(folder, { recursive: true });
  copyFileSync(restic, join(folder, "restic"));
};
