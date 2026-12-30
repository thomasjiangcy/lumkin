import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ConfigProvider, Effect, Layer, Option, Redacted } from "effect";

import { Backups } from "#backups/backups.ts";
import { Restic } from "#backups/restic.ts";
import { Control } from "#control/control.ts";
import type { Bucket } from "#files/s3.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { restic } from "./restic-program.ts";

export const backupsIn = (folder: string) =>
  Layer.fresh(
    Layer.mergeAll(
      Backups.layer.pipe(Layer.provide(Restic.layerAt(restic))),
      LocalSecrets.shared,
    ).pipe(
      Layer.provideMerge(Control.layer),
      Layer.provide(
        ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }), {
          asPrimary: true,
        }),
      ),
    ),
  );

export const turnOn = Effect.fnUntraced(function* (bucket: Bucket) {
  const { connect, codeToSave, codeSaved } = yield* Backups;

  yield* connect(bucket);
  yield* codeSaved(Option.getOrThrow(yield* codeToSave).id);
});

export const resticIn = (address: string, bucket: Bucket, password: string, cache: string) => ({
  env: {
    RESTIC_REPOSITORY: `s3:${address}/${bucket.name}/lumkin-backup`,
    RESTIC_PASSWORD: password,
    RESTIC_CACHE_DIR: cache,
    AWS_ACCESS_KEY_ID: bucket.keyId,
    AWS_SECRET_ACCESS_KEY: Redacted.value(bucket.key),
  },
  encoding: "utf8" as const,
  stdio: "pipe" as const,
});

export type Asking = ReturnType<typeof resticIn>;

export const snapshotsIn = (asking: Asking): ReadonlyArray<unknown> =>
  JSON.parse(execFileSync(restic, ["snapshots", "--json"], asking));

export const restoreInto = (folder: string, asking: Asking) =>
  execFileSync(restic, ["restore", "latest", "--target", folder], asking);

export const joinBlocks = (folder: string, file: string) => {
  const blocks = readdirSync(folder)
    .flatMap((part) => readdirSync(join(folder, part)).map((name) => join(folder, part, name)))
    .toSorted((one, other) => Number(one.split("/").at(-1)) - Number(other.split("/").at(-1)));

  writeFileSync(file, Buffer.concat(blocks.map((block) => readFileSync(block))));
};
