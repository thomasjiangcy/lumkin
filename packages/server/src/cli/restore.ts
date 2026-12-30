import { resolve } from "node:path";
import { text } from "node:stream/consumers";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { Clock, Console, Data, Duration, Effect, Match, Redacted } from "effect";
import { Prompt } from "effect/cli";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { hasBackup } from "#backups/in-bucket.ts";
import { readRecoveryCode } from "#backups/recovery-code.ts";
import { Restic, wrongPassword } from "#backups/restic.ts";
import {
  backupsToRestore,
  downloadBackup,
  isDownloaded,
  putInPlace,
  refuseInUse,
} from "#backups/restoring.ts";
import type { Backup } from "#backups/snapshots.ts";
import { dataDirectory } from "#data-directory.ts";

class RestoreFailed extends Data.TaggedError("RestoreFailed")<{ readonly message: string }> {}

const justNow = Duration.toMillis(Duration.minutes(15));

const dayOf = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const timeOf = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});

const written = ({ at }: Backup) => `${dayOf.format(at)}, ${timeOf.format(at)}`;

const sizeOf = (bytes: number) =>
  bytes < 1000 ** 3 ? `${Math.ceil(bytes / 1000 ** 2)} MB` : `${(bytes / 1000 ** 3).toFixed(1)} GB`;

const inTerminal = () => process.stdin.isTTY && process.stdout.isTTY;

const askForCode = Effect.gen(function* () {
  return inTerminal()
    ? yield* Prompt.Hidden({ message: "Paste your recovery code (it stays hidden):" })
    : Redacted.make(yield* Effect.promise(() => text(process.stdin)));
});

const oldOneStopped = Effect.fnUntraced(function* (newest: Backup, stopped: boolean) {
  if (stopped) {
    return;
  }
  const now = yield* Clock.currentTimeMillis;
  const minutes = Math.max(1, Math.round((now - newest.at) / 60_000));

  yield* Console.log(
    now - newest.at < justNow
      ? `The newest is only ${minutes} min old, so the old server is probably still running.`
      : "The old server must have stopped for good before this one starts.",
  );
  yield* Console.log("If both run, both answer your messages and back up over each other.");
  if (!inTerminal()) {
    return yield* new RestoreFailed({
      message: "Stop the old server, then run this again with --stopped.",
    });
  }
  if (!(yield* Prompt.Confirm({ message: "Has the old server stopped?" }))) {
    return yield* new RestoreFailed({ message: "Nothing was restored." });
  }
});

const choose = Effect.fnUntraced(function* (backups: ReadonlyArray<Backup>, newest: Backup) {
  if (!inTerminal() || backups.length === 1) {
    return newest;
  }
  const isNewest = yield* Prompt.Select({
    message: "Which one do you want back?",
    choices: [
      { title: `The newest, ${written(newest)}`, value: true },
      { title: "An earlier one", value: false },
    ],
  });

  if (isNewest) {
    return newest;
  }
  const day = yield* Prompt.Select({
    message: "From which day?",
    choices: [...new Set(backups.map(({ at }) => dayOf.format(at)))].map((day) => ({
      title: day,
      value: day,
    })),
  });

  return yield* Prompt.Select({
    message: "From what time?",
    choices: backups
      .filter(({ at }) => dayOf.format(at) === day)
      .map((backup) => ({ title: timeOf.format(backup.at), value: backup })),
  });
});

const showProgress = (size: number) => {
  let shown = "";

  return (bytes: number) => {
    const now = `Downloaded ${sizeOf(bytes)} of ${sizeOf(size)}`;

    if (process.stdout.isTTY && now !== shown) {
      process.stdout.write(`\r\u001B[K${now}`);
      shown = now;
    }
  };
};

const finish = Effect.fnUntraced(function* (data: string) {
  yield* putInPlace(data);
  yield* Console.log(
    "Everything is back. Start Lumkin at the same address as before, or your passkeys won't work.",
  );
});

const failed = (message: string) => new RestoreFailed({ message });

export const restore = Effect.fn("cli.restore")(
  function* (stopped: boolean) {
    const data = resolve(yield* dataDirectory);

    if (yield* isDownloaded(data)) {
      return yield* finish(data);
    }
    yield* refuseInUse(data);
    const keys = yield* readRecoveryCode(yield* askForCode);
    const { name } = keys.bucket;

    if (!(yield* hasBackup(keys.bucket))) {
      return yield* failed(`There are no backups in ${name}.`);
    }
    const backups = yield* backupsToRestore(data, keys);
    const [newest] = backups;

    if (newest === undefined) {
      return yield* failed(`There are no finished backups in ${name}.`);
    }
    yield* Console.log(`Found your backups in ${name}. The newest is from ${written(newest)}.`);
    yield* oldOneStopped(newest, stopped);
    const chosen = yield* choose(backups, newest);

    yield* Console.log(`Bringing back ${written(chosen)}`);
    yield* downloadBackup(data, keys, chosen, showProgress(chosen.size));
    if (process.stdout.isTTY) {
      yield* Console.log("");
    }
    yield* Console.log("Checked every database and file");
    yield* finish(data);
  },
  Effect.provide([Restic.layer, FetchHttpClient.layer, NodeFileSystem.layer]),
  Effect.catchTags({
    AlreadyInUse: ({ found }) =>
      Effect.flatMap(dataDirectory, (data) =>
        failed(
          `There's already something in ${resolve(data)}: ${found.slice(0, 5).join(", ")}. ` +
            "If a Lumkin runs here, stop it. Then move that folder away and run this again.",
        ),
      ),
    NotARecoveryCode: () =>
      failed(
        "That isn't a whole recovery code. It starts with lumkin-recovery-, and every character counts.",
      ),
    BucketRefused: () =>
      failed(
        "The bucket didn't accept the key in this code. If you've changed the key since, use the newer recovery code.",
      ),
    BucketUnreachable: () => failed("The bucket isn't answering. Try again in a while."),
    DiskFull: () => failed("There isn't enough room on this disk for the backup."),
    DatabaseDamaged: ({ database }) =>
      failed(`${database} is damaged in this backup. Run this again and choose an earlier one.`),
    ResticFailed: ({ code, message }) =>
      failed(
        code === wrongPassword
          ? "This code doesn't open the backups in that bucket."
          : `The backup couldn't be read: ${message}`,
      ),
    ResticMissing: ({ why }) =>
      failed(
        Match.value(why).pipe(
          Match.when("no-room", () => "There isn't enough room on this disk."),
          Match.when("no-build", () => "Backups can't be read on this kind of computer."),
          Match.when("not-downloaded", () => "restic, which reads the backups, didn't download."),
          Match.exhaustive,
        ),
      ),
  }),
);
