import { mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Data, Effect } from "effect";

import { DiskFull, hasRoomFor } from "#disk.ts";
import { blocksFolder, blockSize } from "./database-blocks.ts";

export class DatabaseDamaged extends Data.TaggedError("DatabaseDamaged")<{
  readonly database: string;
}> {}

const cutDatabases = async (folder: string) => {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });

  return entries
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".db"))
    .map((entry) => join(entry.parentPath, entry.name));
};

const blocksOf = async (folder: string) => {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted((one, other) => Number(basename(one)) - Number(basename(other)));
};

const joinInto = async (file: string, blocks: ReadonlyArray<string>) => {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await using joined = await open(file, "w", 0o600);

  for (const block of blocks) {
    await joined.writeFile(await readFile(block));
  }
  await joined.sync();
};

const isSound = (file: string) => {
  using database = new DatabaseSync(file, { readOnly: true });

  return database.prepare("pragma integrity_check").get()?.["integrity_check"] === "ok";
};

export const joinDatabases = Effect.fn("backups.joinDatabases")(function* (contents: string) {
  const from = join(contents, blocksFolder);

  for (const folder of yield* Effect.promise(() => cutDatabases(from))) {
    const database = relative(from, folder);
    const blocks = yield* Effect.promise(() => blocksOf(folder));
    const size = blocks.length * blockSize;

    if (!(yield* hasRoomFor(contents, size))) {
      return yield* new DiskFull();
    }
    if (blocks.some((block, index) => Number(basename(block)) !== index)) {
      return yield* new DatabaseDamaged({ database });
    }
    yield* Effect.promise(() => joinInto(join(contents, database), blocks));
    const sound = yield* Effect.orElseSucceed(
      Effect.try(() => isSound(join(contents, database))),
      () => false,
    );

    if (!sound) {
      return yield* new DatabaseDamaged({ database });
    }
    yield* Effect.promise(() => rm(folder, { recursive: true }));
  }
  yield* Effect.promise(() => rm(from, { recursive: true, force: true }));
});
