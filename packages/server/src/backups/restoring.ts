import { access, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ConfigProvider, Data, DateTime, Effect, Layer, Schema } from "effect";

import { Control } from "#control/control.ts";
import { DiskFull, hasRoomFor } from "#disk.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { joinDatabases } from "./joining.ts";
import { type Keys, saveKeys } from "./keys.ts";
import { host, type Repository, Restic } from "./restic.ts";

export class AlreadyInUse extends Data.TaggedError("AlreadyInUse")<{
  readonly found: ReadonlyArray<string>;
}> {}

export class UnfinishedRestore extends Data.TaggedError("UnfinishedRestore") {
  override readonly message =
    "A restore was interrupted here. Run lumkin restore again to finish it.";
}

const Snapshots = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      time: Schema.DateTimeUtcFromString,
      summary: Schema.Struct({ total_bytes_processed: Schema.Int }),
    }),
  ),
);

export type Backup = { readonly id: string; readonly at: number; readonly size: number };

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

export const backupsOf = Effect.fn("backups.backupsOf")(function* (data: string, keys: Keys) {
  yield* Effect.promise(() => mkdir(folderIn(data), { recursive: true, mode: 0o700 }));
  const run = yield* (yield* Restic).ready;
  const { answer } = yield* run(repositoryIn(data, keys), workIn(data), [
    "snapshots",
    `--host=${host}`,
    "--no-lock",
  ]);
  const snapshots = yield* Effect.orDie(Schema.decodeEffect(Snapshots)(answer));

  return snapshots
    .map(({ id, time, summary }): Backup => ({
      id,
      at: DateTime.toEpochMillis(time),
      size: summary.total_bytes_processed,
    }))
    .toSorted((one, other) => other.at - one.at);
});

const openedIn = (folder: string) =>
  LocalSecrets.shared.pipe(
    Layer.provide(Control.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }))),
  );

export const downloadBackup = Effect.fn("backups.download")(function* (
  data: string,
  keys: Keys,
  { id, size }: Backup,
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
  yield* Effect.provide(saveKeys(keys), openedIn(contents));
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
