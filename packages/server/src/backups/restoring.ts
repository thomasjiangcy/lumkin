import { access, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ConfigProvider, Data, Effect, Layer } from "effect";

import { Control } from "#control/control.ts";
import { clearShared, setShared } from "#control/settings.ts";
import { DiskFull, hasRoomFor } from "#disk.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { joinDatabases } from "./joining.ts";
import { type Keys, saveKeys, startingNow } from "./keys.ts";
import { type Repository, Restic } from "./restic.ts";
import { type Backup, backupsOf } from "./snapshots.ts";

export class AlreadyInUse extends Data.TaggedError("AlreadyInUse")<{
  readonly found: ReadonlyArray<string>;
}> {}

export class UnfinishedRestore extends Data.TaggedError("UnfinishedRestore") {
  override readonly message =
    "A restore was interrupted here. Run lumkin restore again to finish it.";
}

const folderIn = (data: string) => join(data, "restoring");
const contentsIn = (data: string) => join(folderIn(data), "contents");
const readyIn = (data: string) => join(folderIn(data), "ready");
const main = "control.db";

const exists = (path: string) =>
  Effect.promise(() =>
    access(path).then(
      () => true,
      () => false,
    ),
  );

const namesIn = (folder: string) =>
  Effect.promise(() => readdir(folder).catch((): Array<string> => []));

export const refuseUnfinished = Effect.fn("backups.refuseUnfinished")(function* (data: string) {
  if (yield* exists(contentsIn(data))) {
    return yield* new UnfinishedRestore();
  }
});

export const isDownloaded = (data: string) => exists(readyIn(data));

export const refuseInUse = Effect.fn("backups.refuseInUse")(function* (data: string) {
  const found = (yield* namesIn(data)).filter((name) => name !== "runtime" && name !== "restoring");

  if (found.length > 0) {
    return yield* new AlreadyInUse({ found });
  }
});

const repositoryIn = (data: string, keys: Keys): Repository => ({
  ...keys,
  data: folderIn(data),
});

const workIn = (data: string) => join(folderIn(data), "restic");

export const backupsToRestore = Effect.fn("backups.backupsToRestore")(function* (
  data: string,
  keys: Keys,
) {
  yield* Effect.promise(() => mkdir(folderIn(data), { recursive: true, mode: 0o700 }));

  return yield* backupsOf(repositoryIn(data, keys), workIn(data));
});

const openedIn = (folder: string) =>
  LocalSecrets.shared.pipe(
    Layer.provideMerge(Control.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }))),
  );

export const downloadBackup = Effect.fn("backups.download")(function* (
  data: string,
  keys: Keys,
  { id, at, size }: Backup,
  onProgress: (bytes: number) => void,
) {
  const contents = contentsIn(data);

  yield* Effect.promise(async () => {
    await rm(contents, { recursive: true, force: true });
    await mkdir(contents, { recursive: true, mode: 0o700 });
  });
  if (!(yield* hasRoomFor(contents, size))) {
    return yield* new DiskFull();
  }
  const run = yield* (yield* Restic).ready;

  yield* run(
    repositoryIn(data, keys),
    workIn(data),
    ["restore", id, `--target=${contents}`, "--verify", "--no-lock"],
    {
      onStatus: ({ bytes_restored }) => onProgress(bytes_restored ?? 0),
    },
  );
  yield* joinDatabases(contents);
  yield* Effect.gen(function* () {
    yield* saveKeys(yield* startingNow(keys));
    yield* clearShared("backup.told");
    yield* setShared("backup.restored", at);
  }).pipe(Effect.orDie, Effect.provide(openedIn(contents)));
  yield* Effect.promise(() => writeFile(readyIn(data), ""));
});

export const putInPlace = Effect.fn("backups.putInPlace")(function* (data: string) {
  const contents = contentsIn(data);
  const names = yield* namesIn(contents);

  yield* Effect.promise(async () => {
    for (const name of [...names.filter((name) => name !== main), main]) {
      if (names.includes(name)) {
        await rm(join(data, name), { recursive: true, force: true });
        await rename(join(contents, name), join(data, name));
      }
    }
    await rm(folderIn(data), { recursive: true, force: true });
  });
});
