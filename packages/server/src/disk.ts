import { execFile } from "node:child_process";
import { open, readdir, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { Context, Data, Effect, Stream } from "effect";

export class DiskFull extends Data.TaggedError("DiskFull") {}

export const DiskSpare = Context.Reference<number>("lumkin/DiskSpare", {
  defaultValue: () => 500 * 1000 ** 2,
});

const betweenChecks = 50 * 1000 ** 2;

const flushFile = async (path: string) => {
  await using file = await open(path);

  await file.sync();
};

export const flush = async (path: string): Promise<void> => {
  if (!(await stat(path)).isDirectory()) {
    return flushFile(path);
  }
  if (process.platform === "linux") {
    await promisify(execFile)("sync", ["--file-system", path]);

    return;
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isFile() || entry.isDirectory()) {
      await flush(join(path, entry.name));
    }
  }
};

export const spaceUsed = (path: string) =>
  promisify(execFile)("du", ["-skx", path]).then(
    ({ stdout }) => Number.parseInt(stdout, 10) * 1024,
    () => null,
  );

export const diskLeft = Effect.fnUntraced(function* (directory: string) {
  const { bavail, bfree, blocks, bsize } = yield* Effect.promise(() => statfs(directory));

  return { free: bavail * bsize, used: (blocks - bfree) * bsize, total: blocks * bsize };
});

export const hasRoomFor = Effect.fnUntraced(function* (directory: string, size: number) {
  const spare = yield* DiskSpare;
  const { free } = yield* diskLeft(directory);

  return free >= size + spare;
});

export const whileRoomIn = <E, R>(directory: string, contents: Stream.Stream<Uint8Array, E, R>) =>
  Stream.suspend(() => {
    let unchecked = betweenChecks;

    return Stream.mapEffect(contents, (chunk) => {
      unchecked += chunk.length;

      if (unchecked < betweenChecks) {
        return Effect.succeed(chunk);
      }
      unchecked = 0;

      return Effect.flatMap(hasRoomFor(directory, chunk.length), (fits) =>
        fits ? Effect.succeed(chunk) : Effect.fail(new DiskFull()),
      );
    });
  });
