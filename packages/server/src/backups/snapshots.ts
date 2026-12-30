import { DateTime, Effect, Schema } from "effect";

import { host, type Repository, Restic } from "./restic.ts";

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

export const backupsOf = Effect.fn("backups.backupsOf")(function* (
  repository: Repository,
  folder: string,
) {
  const run = yield* (yield* Restic).ready;
  const { answer } = yield* run(repository, folder, ["snapshots", `--host=${host}`, "--no-lock"]);
  const snapshots = yield* Effect.orDie(Schema.decodeEffect(Snapshots)(answer));

  return snapshots
    .map(({ id, time, summary }): Backup => ({
      id,
      at: DateTime.toEpochMillis(time),
      size: summary.total_bytes_processed,
    }))
    .toSorted((one, other) => other.at - one.at);
});
