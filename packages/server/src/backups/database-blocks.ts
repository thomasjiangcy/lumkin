import { createHash } from "node:crypto";
import { mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

import { Data, Effect } from "effect";

import { databasesIn, filesIn } from "#database/backups.ts";
import { DiskFull, hasRoomFor } from "#disk.ts";

export const blocksFolder = "database-blocks";
export const blockSize = 16 * 1024;
const blocksRead = 64;
const blocksInFolder = 128;
const everyPage = 2 ** 31 - 1;
const longestWait = 5000;

export class DatabasesNotCopied extends Data.TaggedError("DatabasesNotCopied")<{
  readonly files: ReadonlyArray<string>;
}> {}

type Cut = { readonly written: string; readonly hashes: ReadonlyArray<string> };

const statOf = (file: string) => stat(file, { bigint: true }).catch(() => undefined);

const lastWritten = async (file: string) => {
  const found = await Promise.all([statOf(file), statOf(`${file}-wal`)]);

  return found.map((each) => `${each?.ino}:${each?.size}:${each?.mtimeNs}`).join();
};

const copyTo = async (file: string, copy: string) => {
  await rm(copy, { force: true });
  using source = new DatabaseSync(file, { readOnly: true, timeout: longestWait });
  await backup(source, copy, { rate: everyPage });
};

const blockIn = (folder: string, index: number) =>
  join(folder, String(Math.floor(index / blocksInFolder)), String(index));

const cut = async (copy: string, folder: string, before: ReadonlyArray<string>) => {
  if (before.length === 0) {
    await rm(folder, { recursive: true, force: true });
  }
  await using file = await open(copy);
  const buffer = Buffer.alloc(blockSize * blocksRead);
  const hashes: Array<string> = [];

  for (;;) {
    const { bytesRead } = await file.read(buffer, 0, buffer.length, hashes.length * blockSize);

    for (let at = 0; at < bytesRead; at += blockSize) {
      const block = buffer.subarray(at, Math.min(at + blockSize, bytesRead));
      const hash = createHash("sha256").update(block).digest("base64");
      const index = hashes.length;

      if (before[index] !== hash) {
        const path = blockIn(folder, index);

        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, block);
      }
      hashes.push(hash);
    }
    if (bytesRead < buffer.length) {
      break;
    }
  }
  for (let index = hashes.length; index < before.length; index++) {
    await rm(blockIn(folder, index), { force: true });
  }

  return hashes;
};

const everyDatabase = Effect.fnUntraced(function* (data: string) {
  const known = yield* Effect.orDie(databasesIn(data));
  const whatsapp = join(data, "whatsapp");
  const numbers = yield* Effect.orDie(filesIn(whatsapp));
  const files = [
    ...known.flatMap(({ folder, name }) => [
      join(folder, name),
      ...(name === "nook.db" ? [join(folder, "data.db")] : []),
    ]),
    ...numbers.flatMap((id) => ["session.db", "sent.db"].map((name) => join(whatsapp, id, name))),
  ];
  const found = yield* Effect.promise(() => Promise.all(files.map(statOf)));

  return files.flatMap((file, index) => {
    const size = found[index]?.size;

    return size === undefined ? [] : [{ file, size: Number(size) }];
  });
});

export const databaseBlocks = Effect.fnUntraced(function* (
  data: string,
  into: string,
  copy: string,
) {
  const cuts = new Map<string, Cut>();

  yield* Effect.promise(() => rm(into, { recursive: true, force: true }));

  return Effect.gen(function* () {
    const databases = yield* everyDatabase(data);
    const files = new Set(databases.map(({ file }) => file));
    const failed: Array<string> = [];

    yield* Effect.promise(() => mkdir(into, { recursive: true, mode: 0o700 }));
    for (const gone of [...cuts.keys()].filter((file) => !files.has(file))) {
      yield* Effect.promise(() =>
        rm(join(into, relative(data, gone)), { recursive: true, force: true }),
      );
      cuts.delete(gone);
    }
    for (const { file, size } of databases) {
      const written = yield* Effect.promise(() => lastWritten(file));
      const before = cuts.get(file);

      if (before?.written === written) {
        continue;
      }
      if (!(yield* hasRoomFor(into, before === undefined ? size * 2 : size))) {
        return yield* new DiskFull();
      }
      const folder = join(into, relative(data, file));

      yield* Effect.tryPromise(async () => {
        cuts.set(file, { written: "", hashes: [] });
        await copyTo(file, copy);
        cuts.set(file, { written, hashes: await cut(copy, folder, before?.hashes ?? []) });
      }).pipe(
        Effect.ensuring(Effect.promise(() => rm(copy, { force: true }))),
        Effect.uninterruptible,
        Effect.catch((error) => {
          failed.push(file);

          return Effect.logWarning("Couldn't copy a database", { file }, error);
        }),
      );
    }

    return { copied: [...files].filter((file) => !failed.includes(file)), failed };
  }).pipe(Effect.withSpan("backups.databaseBlocks"));
});
