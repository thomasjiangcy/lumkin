import { randomBytes, randomUUID } from "node:crypto";
import { access, mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";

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
import { rehearsing } from "#database/backups.ts";
import type { DiskFull } from "#disk.ts";
import { type Bucket, type BucketRefused, type BucketUnreachable } from "#files/s3.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { SecretStore } from "#secrets/store.ts";
import { vmsFolder } from "#work/vms.ts";
import { blocksFolder, databaseBlocks } from "./database-blocks.ts";
import { hasBackup } from "./in-bucket.ts";
import { type SavedKeys, savedKeys, saveKeys, startingNow } from "./keys.ts";
import { type Progress, readProgress, saveProgress } from "./progress.ts";
import {
  alreadyLocked,
  host,
  type Repository,
  Restic,
  ResticFailed,
  type ResticMissing,
  wrongPassword,
} from "./restic.ts";
import { recoveryCode } from "./recovery-code.ts";
import { type Backup, backupsOf } from "./snapshots.ts";

export class BucketHasBackup extends Data.TaggedError("BucketHasBackup") {}

export class NotCopied extends Data.TaggedError("NotCopied")<{
  readonly files: ReadonlyArray<string>;
}> {}

export type Failure =
  | BucketRefused
  | BucketUnreachable
  | NotCopied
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

export interface CodeToSave {
  readonly id: string;
  readonly name: string;
  readonly host: string;
  readonly changed: boolean;
}

type Waiting = { readonly id: string; readonly changed: boolean; readonly keys: SavedKeys };

const someUnread = 3;
const tidiesEvery = Duration.toMillis(Duration.days(1));
const longestTidy = Duration.minutes(5);
const mostPerTidy = "200M";

const work = "bucket-backup";
const remakeable = ["runtime", "browsing", "restoring", rehearsing, work, vmsFolder];
const beforeMigrations = ["backups", "people/*/backups", "nooks/*/backups", "whatsapp/*/backups"];

const literally = (path: string) => path.replaceAll(/[\\*?[]/g, String.raw`\$&`);

const stillThere = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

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
  const waiting = yield* Ref.make<Option.Option<Waiting>>(Option.none());

  const copyDatabases = yield* databaseBlocks(
    data,
    join(data, blocksFolder),
    join(folder, "copy.db"),
  );

  const saved = Effect.provideContext(savedKeys, context);
  const current = Effect.map(saved, (kept) => Option.filter(kept, ({ on }) => on));
  const save = (keys: SavedKeys) =>
    Effect.andThen(
      Effect.provideContext(saveKeys(keys), context),
      SubscriptionRef.update(version, (n) => n + 1),
    );
  const inBucket = (bucket: Bucket) => Effect.provideContext(hasBackup(bucket), context);

  const sameBackup = Effect.fnUntraced(function* (
    before: Option.Option<SavedKeys>,
    bucket: Bucket,
  ) {
    if (Option.isNone(before)) {
      return yield* new BucketHasBackup();
    }
    const keys: SavedKeys = { ...before.value, bucket, on: true };
    const run = yield* restic.ready;

    yield* run({ ...keys, data }, folder, ["cat", "config", "--no-lock"]).pipe(
      Effect.catchIf(
        ({ code }) => code === wrongPassword,
        () => new BucketHasBackup(),
      ),
    );

    return keys;
  });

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

    return summary === undefined
      ? yield* new ResticFailed({ code: 1, message: "The backup couldn't be checked" })
      : (summary.num_errors ?? 0) > 0;
  });

  const tidyOnceADay = Effect.fnUntraced(function* (repository: Repository, progress: Progress) {
    const now = yield* Clock.currentTimeMillis;

    if (progress.tidiedAt !== null && now - progress.tidiedAt < tidiesEvery) {
      return;
    }
    const checked = yield* tidy(repository).pipe(
      Effect.timeout(longestTidy),
      Effect.asSome,
      Effect.catch((error) =>
        Effect.as(Effect.logWarning("Couldn't tidy the backup", error), Option.none<boolean>()),
      ),
    );
    const damaged = Option.getOrElse(checked, () => false);

    if (damaged) {
      yield* Effect.logError("The backup is damaged");
    }
    yield* saveProgress(folder, {
      ...progress,
      tidiedAt: now,
      checkedAt: Option.isSome(checked) ? now : progress.checkedAt,
      damaged: progress.damaged || damaged,
    });
  });

  const backUp = Effect.gen(function* () {
    const kept = yield* current;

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
      message_type === "error" && item !== undefined ? [resolve(data, item)] : [],
    );
    const there = yield* Effect.promise(() => Promise.all(unread.map(stillThere)));
    const missed = [...databases.failed, ...unread.filter((_, index) => there[index])];
    const before = yield* readProgress(folder, since);
    const progress = {
      ...before,
      safeUpTo: missed.length === 0 ? startedAt : before.safeUpTo,
    };

    yield* saveProgress(folder, progress);
    yield* tidyOnceADay(repository, progress);
    if (missed.length > 0) {
      return yield* new NotCopied({ files: missed });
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
      const kept = yield* current;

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
    codeToSave: Effect.map(
      Ref.get(waiting),
      Option.map(({ id, changed, keys: { bucket } }) => ({
        id,
        changed,
        name: bucket.name,
        host: new URL(bucket.url).host,
      })),
    ),
    connect: Effect.fn("backups.connect")(function* (bucket) {
      const before = yield* saved;
      const keys = (yield* inBucket(bucket))
        ? yield* sameBackup(before, bucket)
        : yield* startingNow({
            bucket,
            password: Redacted.make(randomBytes(32).toString("base64url")),
          });

      yield* Ref.set(
        waiting,
        Option.some({
          id: randomUUID(),
          changed: Option.exists(before, ({ on }) => on),
          keys,
        }),
      );
    }),
    codeSaved: Effect.fn("backups.codeSaved")(function* (id) {
      const wanted = Option.filter(yield* Ref.get(waiting), (each) => each.id === id);

      if (Option.isSome(wanted)) {
        yield* save(wanted.value.keys);
        yield* Ref.set(waiting, Option.none());
        yield* Ref.set(failure, null);
      }

      return Option.map(wanted, ({ changed }) => ({ changed }));
    }),
    code: Effect.gen(function* () {
      const next = yield* Ref.get(waiting);

      return Option.map(
        Option.isSome(next) ? Option.some(next.value.keys) : yield* current,
        recoveryCode,
      );
    }),
    kept: Effect.gen(function* () {
      const kept = yield* current;

      return Option.isNone(kept)
        ? []
        : yield* Effect.provideService(backupsOf({ ...kept.value, data }, folder), Restic, restic);
    }),
    turnOff: Effect.gen(function* () {
      const kept = yield* current;

      if (Option.isSome(kept)) {
        yield* save({ ...kept.value, on: false });
      }
    }).pipe(Effect.withSpan("backups.turnOff")),
    backUp,
  });
});

export class Backups extends Context.Service<
  Backups,
  {
    readonly changes: Stream.Stream<number>;
    readonly status: Effect.Effect<Status>;
    readonly codeToSave: Effect.Effect<Option.Option<CodeToSave>>;
    readonly connect: (
      bucket: Bucket,
    ) => Effect.Effect<
      void,
      BucketHasBackup | BucketRefused | BucketUnreachable | ResticFailed | ResticMissing
    >;
    readonly codeSaved: (id: string) => Effect.Effect<Option.Option<{ readonly changed: boolean }>>;
    readonly code: Effect.Effect<Option.Option<Redacted.Redacted<string>>>;
    readonly kept: Effect.Effect<ReadonlyArray<Backup>, ResticFailed | ResticMissing>;
    readonly turnOff: Effect.Effect<void>;
    readonly backUp: Effect.Effect<void, Failure>;
  }
>()("lumkin/Backups") {
  static readonly layer = Layer.effect(Backups, make).pipe(
    Layer.provide([LocalSecrets.shared, FetchHttpClient.layer, NodeFileSystem.layer]),
  );
}
