import { join } from "node:path";

import { Effect, FileSystem } from "effect";

export const rehearsing = "rehearsing";

export const filesIn = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readDirectory(folder).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed([]),
    ),
  );
});

const madeAt = (backup: string) => Number(/^(\d+)-before-.+\.db$/.exec(backup)?.[1] ?? Number.NaN);

export const databasesIn = Effect.fn("database.databasesIn")(function* (data: string) {
  const people = join(data, "people");
  const nooks = join(data, "nooks");

  return [
    { folder: data, name: "control.db" as const },
    ...(yield* filesIn(people)).map((id) => ({
      folder: join(people, id),
      name: "lumkin.db" as const,
    })),
    ...(yield* filesIn(nooks)).map((id) => ({ folder: join(nooks, id), name: "nook.db" as const })),
  ];
});

export const backupsSince = Effect.fn("database.backupsSince")(function* (
  data: string,
  since: number,
) {
  return yield* Effect.forEach(yield* databasesIn(data), ({ folder, name }) =>
    Effect.map(filesIn(join(folder, "backups")), (files) => ({
      database: join(folder, name),
      backups: files
        .filter((file) => madeAt(file) >= since)
        .sort((one, other) => madeAt(one) - madeAt(other))
        .map((file) => join(folder, "backups", file)),
    })),
  );
});

export const restoreFrom = Effect.fn("database.restoreFrom")(function* (
  database: string,
  backup: string,
) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(`${database}-wal`, { force: true });
  yield* fs.remove(`${database}-shm`, { force: true });
  yield* fs.rename(backup, database);
});
