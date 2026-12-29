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
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { dataDirectory } from "#data-directory.ts";
import type { DiskFull } from "#disk.ts";
import {
  type Bucket,
  type BucketRefused,
  bucketRequests,
  type BucketUnreachable,
  SavedBucket,
} from "#files/s3.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { databaseBlocks, DatabasesNotCopied } from "./database-blocks.ts";
import { type Progress, readProgress, saveProgress } from "./progress.ts";
import {
  alreadyLocked,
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

const Saved = Schema.fromJsonString(
  Schema.Struct({
    bucket: SavedBucket,
    password: Schema.RedactedFromValue(Schema.String),
    since: Schema.Int,
  }),
);

const secret = "backup";
const folderInBucket = "lumkin-backup";
const host = "lumkin";
const someUnread = 3;
const tidiesEvery = Duration.toMillis(Duration.days(1));
const longestTidy = Duration.minutes(5);
const mostPerTidy = "200M";

const work = "bucket-backup";
const blocks = "database-blocks";
const remakeable = ["runtime", "browsing", work];
const beforeMigrations = ["backups", "people/*/backups", "nooks/*/backups", "whatsapp/*/backups"];

const literally = (path: string) => path.replaceAll(/[\\*?[]/g, String.raw`\$&`);

const isNotFound = (error: BucketRefused | BucketUnreachable) =>
  error._tag === "BucketRefused" && error.status === 404 && error.code !== "NoSuchBucket";

const make = Effect.gen(function* () {
  const context = yield* Effect.context<
    FileSystem.FileSystem | Effect.Services<ReturnType<typeof bucketRequests>>
  >();
  const secrets = yield* SecretStore;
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

  const copyDatabases = yield* databaseBlocks(data, join(data, blocks), join(folder, "copy.db"));

  const saved = Effect.gen(function* () {
    const value = yield* secrets.get(secret);

    return yield* Option.match(value, {
      onNone: () => Effect.succeedNone,
      onSome: (text) => Effect.asSome(Schema.decodeEffect(Saved)(Redacted.value(text))),
    });
  }).pipe(Effect.orDie);

  const hasBackup = Effect.fnUntraced(function* (bucket: Bucket) {
    const { send } = yield* bucketRequests(bucket);

    return yield* send("GET", `${folderInBucket}/config`).pipe(
      Effect.as(true),
      Effect.catchIf(isNotFound, () => Effect.succeed(false)),
    );
  }, Effect.provideContext(context));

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
    const messages = yield* run(
      repository,
      folder,
      ["check", `--read-data-subset=${mostPerTidy}`],
      [0, 1],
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
    const repository = { bucket, password, folder: folderInBucket, data };
    const startedAt = yield* Clock.currentTimeMillis;
    const exists = yield* hasBackup(bucket);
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
      [0, someUnread],
    );
    const messages = yield* copy.pipe(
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
      if (yield* hasBackup(bucket)) {
        return yield* new BucketHasBackup();
      }
      const value = yield* Effect.orDie(
        Schema.encodeEffect(Saved)({
          bucket,
          password: Redacted.make(randomBytes(32).toString("base64url")),
          since: yield* Clock.currentTimeMillis,
        }),
      );

      yield* Effect.orDie(secrets.set(secret, Redacted.make(value)));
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
