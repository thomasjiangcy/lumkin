import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";

import { Clock, Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { AskNook } from "./processes.ts";

const mostCopies = 10;
const copyName = /^(\d+)-v(\d+)\.db$/;

export type Copy = {
  readonly file: string;
  readonly version: number;
  readonly takenAt: number;
};

const folderOf = (folder: string) => join(folder, "data-backups");

export const dataCopies = (folder: string) =>
  Effect.promise(async (): Promise<ReadonlyArray<Copy>> => {
    const names = await readdir(folderOf(folder)).catch(() => []);

    return names
      .flatMap((name) => {
        const [, takenAt, version] = copyName.exec(name) ?? [];

        return takenAt === undefined
          ? []
          : [
              {
                file: join(folderOf(folder), name),
                version: Number(version),
                takenAt: Number(takenAt),
              },
            ];
      })
      .toSorted((one, other) => other.takenAt - one.takenAt);
  });

export const keepCopy = Effect.fnUntraced(function* (
  ask: AskNook,
  folder: string,
  version: number,
) {
  const now = yield* Clock.currentTimeMillis;
  const [last] = yield* dataCopies(folder);
  const takenAt = Math.max(now, (last?.takenAt ?? 0) + 1);

  yield* Effect.promise(() => mkdir(folderOf(folder), { recursive: true, mode: 0o700 }));
  yield* ask({
    type: "copy",
    from: join(folder, "data.db"),
    to: join(folderOf(folder), `${takenAt}-v${version}.db`),
  });
  const old = (yield* dataCopies(folder)).slice(mostCopies);
  yield* Effect.promise(() => Promise.all(old.map(({ file }) => rm(file, { force: true }))));
});

const waiting = "data-waiting.db";

export const waitingData = (folder: string) => join(folder, waiting);

export const swapInWaiting = (folder: string) =>
  Effect.tryPromise(async () => {
    const names = await readdir(folder);

    if (names.includes(waiting)) {
      await rm(join(folder, "data.db-journal"), { force: true });
      await rename(waitingData(folder), join(folder, "data.db"));
    }
  });

export const finishRestoring = Effect.fnUntraced(function* (folder: string) {
  const sql = yield* SqlClient.SqlClient;
  const [restoring] = yield* sql`select seq from restoring`;

  if (restoring === undefined) {
    return yield* Effect.promise(() => rm(waitingData(folder), { force: true }));
  }
  yield* Effect.orDie(swapInWaiting(folder));
  yield* sql`delete from restoring`;
});
