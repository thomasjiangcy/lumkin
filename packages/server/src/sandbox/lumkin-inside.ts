import { constants } from "node:fs";
import { copyFile, link, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect } from "effect";

import { flush } from "#disk.ts";
import { builds } from "#releases/builds.ts";
import { isRelease } from "#releases/releases.ts";
import { downloadSigned, UpdateFailed } from "#releases/update.ts";
import { version } from "#version.ts";

const versionsFolder = (folder: string) => join(folder, "lumkin");

export const insideFolder = (folder: string, of = version) => join(versionsFolder(folder), of);

const program = (folder: string, of = version) => join(insideFolder(folder, of), "lumkin");

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

export const hasInside = (folder: string) => exists(program(folder));

const runsInside = process.platform === "linux" && sea.isSea();
const buildInside = builds.find(
  ({ platform, arch }) => platform === "linux" && arch === process.arch,
);

const takeOwn = (partial: string) =>
  Effect.promise(async () => {
    await rm(partial, { force: true });
    await link(process.execPath, partial).catch(() =>
      copyFile(process.execPath, partial, constants.COPYFILE_FICLONE),
    );
  });

const fetchInside = Effect.fnUntraced(function* (folder: string, partial: string, of: string) {
  if (buildInside === undefined || !isRelease(of)) {
    return yield* new UpdateFailed({
      message: `There's no Linux build of Lumkin ${of} for ${process.arch}.`,
    });
  }
  yield* downloadSigned(of, buildInside.file, partial, join(folder, "trust"));
});

export const bringInside = Effect.fn("sandbox.bringInside")(function* (
  folder: string,
  of = version,
) {
  const place = program(folder, of);
  const partial = `${place}.partial`;

  yield* Effect.promise(() => mkdir(insideFolder(folder, of), { recursive: true }));
  yield* runsInside ? takeOwn(partial) : fetchInside(folder, partial, of);
  yield* Effect.promise(async () => {
    await flush(partial);
    await rename(partial, place);
  });
});

export const bringVoxl = Effect.fn("sandbox.bringVoxl")(
  function* (folder: string) {
    const place = join(insideFolder(folder), "voxl");
    const partial = `${place}.partial`;

    if (!isRelease(version) || (yield* Effect.promise(() => exists(place)))) {
      return;
    }
    yield* downloadSigned(
      version,
      `lumkin-voxl-linux-${process.arch}`,
      partial,
      join(folder, "trust"),
    );
    yield* Effect.promise(async () => {
      await flush(partial);
      await rename(partial, place);
    });
  },
  Effect.catchTag("UpdateFailed", ({ message }) =>
    Effect.logWarning(`Nobody can watch this machine's browser yet: ${message}`),
  ),
);

export const removeOlderInside = (folder: string) =>
  Effect.promise(async () => {
    for (const other of await readdir(versionsFolder(folder))) {
      if (other !== version) {
        await rm(join(versionsFolder(folder), other), { recursive: true, force: true });
      }
    }
  });
