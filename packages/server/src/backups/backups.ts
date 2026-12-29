import { randomBytes } from "node:crypto";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Ref,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { dataDirectory } from "#data-directory.ts";
import type { DiskFull } from "#disk.ts";
import { type Bucket, type BucketRefused, type BucketUnreachable } from "#files/s3.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { blocksFolder, databaseBlocks, DatabasesNotCopied } from "./database-blocks.ts";
import { hasBackup } from "./in-bucket.ts";
import { savedKeys, saveKeys } from "./keys.ts";
import { type Progress, readProgress, saveProgress } from "./progress.ts";
import {
  alreadyLocked,
  host,
  type Repository,
  Restic,
  type ResticFailed,
  type ResticMissing,
} from "./restic.ts";

export class BucketHasBackup extends Data.TaggedError("BucketHasBackup") {}

type Failure =
  | BucketRefused
  | BucketUnreachable
  | DatabasesNotCopied
  | DiskFull
  | ResticFailed
  | ResticMissing;

export type Status =
  | { readonly _tag: "Off" }
  | (Progress & {
      readonly _tag: "On";
      readonly name: string;
      readonly host: string;
      readonly failure: Failure | null;
    });

const someUnread = 3;
const tidiesEvery = Duration.toMillis(Duration.days(1));
const longestTidy = Duration.minutes(5);
const mostPerTidy = "200M";

const work = "bucket-backup";
const remakeable = ["runtime", "browsing", "restoring", work];
const beforeMigrations = ["backups", "people/*/backups", "nooks/*/backups", "whatsapp/*/backups"];

const literally = (path: string) => path.replaceAll(/[\\*?[]/g, String.raw`\$&`);

const make = Effect.gen(function* () {
  const context = yield* Effect.context<
    FileSystem.FileSystem | SecretStore | Effect.Services<ReturnType<typeof hasBackup>>
  >();
  const restic = yield* Restic;
  const given = yield* dataDirectory;
  const data = yield* Effect.promise(async () => {
    await mkdir(given, { recursive: true, mode: 0o700 });

    return realpath(given);
  });
  const folder = join(data, work);
  const oneAtATime = yield* Semaphore.make(1);
  const version = yield* SubscriptionRef.make(0);
  const failure = yield* Ref.make<Failure | null>(null);

  const copyDatabases = yield* databaseBlocks(
    data,
    join(data, blocksFolder),
    join(folder, "copy.db"),
  );

  const saved = Effect.provideContext(savedKeys, context);
  const inBucket = (bucket: Bucket) => Effect.provideContext(hasBackup(bucket), context);

  const tidy = Effect.fn("backups.tidy")(function* (repository: Repository) {
    const run = yield* restic.ready;

    yield* run(repository, folder, ["unlock"]);
    yield* run(repository, folder, [
      "forget",
      "--group-by=host",
      "--keep-hourly=24",
      "--keep-daily=7",
      "--keep-weekly=4",
      "--keep-monthly=6",
      "--prune",
      `--max-repack-size=${mostPerTidy}`,
    ]);
    const { messages } = yield* run(
      repository,
      folder,
      ["check", `--read-data-subset=${mostPerTidy}`],
      { accepts: [0, 1] },
    );
    const summary = messages.find(({ message_type }) => message_type === "summary");

    return (summary?.num_errors ?? 0) > 0;
  });

  const tidyOnceADay = Effect.fnUntraced(function* (repository: Repository, progress: Progress) {
    const now = yield* Clock.currentTimeMillis;

    if (progress.tidiedAt !== null && now - progress.tidiedAt < tidiesEvery) {
      return;
    }
    const damaged = yield* tidy(repository).pipe(
      Effect.timeout(longestTidy),
      Effect.catch((error) =>
        Effect.as(Effect.logWarning("Couldn't tidy the backup", error), false),
      ),
    );

    if (damaged) {
      yield* Effect.logError("The backup is damaged");
    }
    yield* saveProgress(folder, {
      ...progress,
      tidiedAt: now,
      damaged: progress.damaged || damaged,
    });
  });

  const backUp = Effect.gen(function* () {
    const kept = yield* saved;

    if (Option.isNone(kept)) {
      return;
    }
    const { bucket, password, since } = kept.value;
    const repository = { bucket, password, data };
    const startedAt = yield* Clock.currentTimeMillis;
    const exists = yield* inBucket(bucket);
    const run = yield* restic.ready;

    yield* Effect.promise(() => mkdir(folder, { recursive: true, mode: 0o700 }));
    if (!exists) {
      yield* run(repository, folder, ["init"]);
    }
    const databases = yield* copyDatabases;
    const left = [
      ...databases.copied.flatMap((file) =>
        ["", "-wal", "-shm", "-journal"].map((end) => literally(`${file}${end}`)),
      ),
      ...[...remakeable, ...beforeMigrations].map((path) => `${literally(data)}/${path}`),
    ];
    const copy = run(
      repository,
      folder,
      [
        "backup",
        ".",
        `--host=${host}`,
        "--group-by=host",
        "--no-scan",
        "--skip-if-unchanged",
        ...left.map((path) => `--exclude=${path}`),
      ],
      { accepts: [0, someUnread] },
    );
    const { messages } = yield* copy.pipe(
      Effect.catchIf(
        (error) => error.code === alreadyLocked,
        () => Effect.andThen(run(repository, folder, ["unlock"]), copy),
      ),
    );
    const unread = messages.flatMap(({ message_type, item }) =>
      message_type === "error" && item !== undefined ? [item] : [],
    );

    if (unread.length > 0) {
      yield* Effect.logWarning("Some files couldn't be backed up", { files: unread });
    }
    const before = yield* readProgress(folder, since);
    const progress = {
      ...before,
      safeUpTo: databases.failed.length === 0 ? startedAt : before.safeUpTo,
      unread,
    };

    yield* saveProgress(folder, progress);
    yield* tidyOnceADay(repository, progress);
    if (databases.failed.length > 0) {
      return yield* new DatabasesNotCopied({ files: databases.failed });
    }
    yield* Ref.set(failure, null);
  }).pipe(
    Effect.tapError((error) => Ref.set(failure, error)),
    Effect.withSpan("backups.backUp"),
    (effect) => oneAtATime.withPermit(effect),
    Effect.provideContext(context),
  );

  return Backups.of({
    changes: SubscriptionRef.changes(version),
    status: Effect.gen(function* () {
      const kept = yield* saved;

      if (Option.isNone(kept)) {
        return { _tag: "Off" };
      }
      const { bucket, since } = kept.value;

      return {
        ...(yield* readProgress(folder, since)),
        _tag: "On",
        name: bucket.name,
        host: new URL(bucket.url).host,
        failure: yield* Ref.get(failure),
      };
    }),
    turnOn: Effect.fn("backups.turnOn")(function* (bucket) {
      if (yield* inBucket(bucket)) {
        return yield* new BucketHasBackup();
      }
      const password = Redacted.make(randomBytes(32).toString("base64url"));

      yield* Effect.provideContext(saveKeys({ bucket, password }), context);
      yield* SubscriptionRef.update(version, (n) => n + 1);
    }),
    backUp,
  });
});

export class Backups extends Context.Service<
  Backups,
  {
    readonly changes: Stream.Stream<number>;
    readonly status: Effect.Effect<Status>;
    readonly turnOn: (
      bucket: Bucket,
    ) => Effect.Effect<void, BucketHasBackup | BucketRefused | BucketUnreachable>;
    readonly backUp: Effect.Effect<void, Failure>;
  }
>()("lumkin/Backups") {
  static readonly layer = Layer.effect(Backups, make).pipe(
    Layer.provide([LocalSecrets.shared, FetchHttpClient.layer, NodeFileSystem.layer]),
  );
}
