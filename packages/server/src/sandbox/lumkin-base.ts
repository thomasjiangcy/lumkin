import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  type FileSystem,
  Layer,
  Schedule,
  type Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { flush, hasRoomFor } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { bringInside, hasInside, removeOlderInside } from "./lumkin-inside.ts";
import { canStart, lumkinBase, type Setup, type SnapshotState, type WhyNot } from "./setup.ts";
import {
  programIn,
  smolvm,
  SmolvmFailed,
  smolvmFolder,
  smolvmIn,
  smolvmVersion,
} from "./smolvm.ts";

const image = "debian:trixie-slim";
const packages = [
  "ca-certificates",
  "chromium",
  "chromium-sandbox",
  "fonts-liberation",
  "fonts-noto-cjk",
  "fonts-noto-color-emoji",
  "fonts-noto-core",
  "openbox",
  "procps",
  "x11-xserver-utils",
  "xvfb",
];
const recipe = [
  "set -e",
  "export DEBIAN_FRONTEND=noninteractive",
  "apt-get update -qq",
  `apt-get install -y -qq --no-install-recommends -o Dpkg::Options::=--force-unsafe-io ${packages.join(" ")}`,
  "apt-get clean",
  "useradd --create-home --uid 1000 browser",
  "mkdir -p /tmp/.X11-unix",
  "chmod 1777 /tmp/.X11-unix",
  "chromium --version",
].join("\n");

const madeFrom = createHash("sha256")
  .update([smolvmVersion, image, recipe].join("\n"))
  .digest("hex")
  .slice(0, 12);

export const baseFile = `lumkin-base-${madeFrom}.smolmachine`;

const basesFolder = (folder: string) => join(folder, "bases");

export const baseIn = (folder: string) => join(basesFolder(folder), baseFile);

const room = 6 * 1000 ** 3;
const roomForLumkin = 1000 ** 3;
const longest = Duration.minutes(30);
const betweenLooks = Duration.hours(1);
const mostAge = Duration.days(7);
const betweenRebuilds = Duration.days(1);
const mostUsers = 1000;
const backoff = Schedule.min([
  Schedule.exponential(Duration.minutes(1), 2),
  Schedule.spaced(betweenLooks),
]).pipe(Schedule.jittered);
const { name, os } = lumkinBase;
const kvm = "/dev/kvm";

const longestReason = 500;

const failed = (cause: Cause.Cause<unknown>): SnapshotState => {
  const error = Cause.squash(cause);

  return {
    type: "failed",
    because: (error instanceof Error ? error.message : String(error)).slice(-longestReason),
  };
};

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const obstacle = async (smolvm: Wanted | undefined): Promise<WhyNot | undefined> => {
  if (smolvm === undefined) {
    return "system";
  }
  if (process.platform !== "linux") {
    return undefined;
  }
  if (!(await exists(kvm))) {
    return "virtualization";
  }

  return access(kvm, constants.R_OK | constants.W_OK).then(
    () => undefined,
    () => "permission",
  );
};

type Found = { readonly obstacle: WhyNot | undefined; readonly base: SnapshotState };

const setupFrom = ({ obstacle, base }: Found): Setup => {
  const kind = { os, arch: process.arch };

  return {
    runs: [
      obstacle === undefined ? { ...kind, can: true } : { ...kind, can: false, why: obstacle },
    ],
    snapshots: [{ name, state: base }],
  };
};

const able = (base: SnapshotState): Found => ({ obstacle: undefined, base });

const remove = (path: string) => Effect.promise(() => rm(path, { recursive: true, force: true }));

const make = Effect.fnUntraced(function* (folder: string, smolvm: Wanted | undefined) {
  const scope = yield* Effect.scope;
  const context = yield* Effect.context<
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
  >();
  const bases = basesFolder(folder);
  const base = baseIn(folder);
  const building = join(folder, "building");
  const download =
    smolvm === undefined
      ? undefined
      : yield* downloader("SmolVM", smolvmVersion, [smolvm], smolvmFolder(folder));
  const run = smolvmIn(programIn(folder), join(building, "state"));
  const clear = Effect.gen(function* () {
    if (yield* Effect.promise(() => exists(building))) {
      yield* Effect.ignore(run(["machine", "stop"], "--name", name));
      yield* Effect.ignore(run(["machine", "delete"], "--name", name, "--force"));
      yield* remove(building);
    }
  });

  const users = yield* Semaphore.make(mostUsers);
  const removeOlder = Effect.promise(async () => {
    for (const other of await readdir(bases)) {
      if (join(bases, other) !== base) {
        await rm(join(bases, other), { recursive: true, force: true });
      }
    }
  });

  const build = Effect.gen(function* () {
    if (download === undefined) {
      return yield* new SmolvmFailed({ message: "There's no SmolVM for this machine." });
    }
    const downloaded = yield* download.finished("machine");

    if (downloaded._tag !== "Ready") {
      return yield* new SmolvmFailed({
        message:
          downloaded._tag === "Failed"
            ? `Couldn't download SmolVM. ${downloaded.message}`
            : "Couldn't download SmolVM.",
      });
    }
    const packed = join(building, name);

    yield* Effect.promise(() => mkdir(building));
    yield* run(
      ["machine", "create"],
      "--name",
      name,
      "--image",
      image,
      "--cpus",
      "4",
      "--mem",
      "4096",
      "--disk-durability",
      "deferred",
      "--net",
      "--net-backend",
      "virtio-net",
      "--block-private",
      "--",
      "sleep",
      "infinity",
    );
    yield* run(["machine", "start"], "--name", name);
    yield* run(["machine", "exec"], "--name", name, "--", "sh", "-c", recipe);
    yield* run(["machine", "stop"], "--name", name);
    yield* run(["pack", "create"], "--from-vm", name, "--output", packed);
    yield* Effect.promise(async () => {
      await mkdir(bases, { recursive: true });
      await flush(`${packed}.smolmachine`);
    });
  }).pipe(
    Effect.timeout(longest),
    Effect.andThen(
      users.withPermits(mostUsers)(
        Effect.promise(() => rename(join(building, `${name}.smolmachine`), base)),
      ),
    ),
    Effect.ensuring(clear),
  );

  const look = Effect.promise(async (): Promise<Found> => ({
    obstacle: await obstacle(smolvm),
    base: { type: (await exists(base)) && (await hasInside(folder)) ? "ready" : "absent" },
  }));

  const latest = yield* SubscriptionRef.make(yield* look);

  const setUp = Effect.gen(function* () {
    const found = yield* look;

    if (found.obstacle !== undefined) {
      return found;
    }
    yield* clear;
    if (found.base.type === "absent") {
      yield* Effect.promise(() => mkdir(folder, { recursive: true, mode: 0o700 }));
      const hasBase = yield* Effect.promise(() => exists(base));

      if (!(yield* hasRoomFor(folder, hasBase ? roomForLumkin : room))) {
        return able({ type: "no-room" });
      }
      yield* SubscriptionRef.set(latest, able({ type: "preparing" }));
      if (!(yield* Effect.promise(() => hasInside(folder)))) {
        yield* bringInside(folder);
      }
      if (!hasBase) {
        yield* Effect.logInfo("Building lumkin-base, which this machine's sandboxes start from");
        yield* build;
        yield* Effect.logInfo("Built lumkin-base");
      }
    }
    yield* removeOlder;
    yield* removeOlderInside(folder);

    return yield* look;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logWarning("Couldn't build lumkin-base. Trying again later.", cause),
        able(failed(cause)),
      ),
    ),
    Effect.tap((ended) => SubscriptionRef.set(latest, ended)),
  );

  const untilReady = Effect.repeat(setUp, {
    schedule: backoff,
    until: (found) => canStart(setupFrom(found), lumkinBase),
  });

  let triedAt = -Infinity;

  const isOld = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const { mtimeMs } = yield* Effect.promise(() => stat(base));

    return (
      now - mtimeMs > Duration.toMillis(mostAge) &&
      now - triedAt > Duration.toMillis(betweenRebuilds)
    );
  });

  const rebuildWhenOld = Effect.gen(function* () {
    if (!(yield* isOld) || !(yield* hasRoomFor(folder, room))) {
      return;
    }
    triedAt = yield* Clock.currentTimeMillis;
    yield* Effect.logInfo("Building lumkin-base again, for its security updates");
    yield* build;
    yield* Effect.logInfo("Built lumkin-base again");
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Couldn't build lumkin-base again. Keeping the one from before.", cause),
    ),
  );

  return {
    use: Effect.asVoid(Effect.acquireRelease(users.take(1), () => users.release(1))),
    setup: Effect.map(SubscriptionRef.get(latest), setupFrom),
    setups: Stream.map(Stream.changes(SubscriptionRef.changes(latest)), setupFrom),
    keepReady: yield* untilReady.pipe(
      Effect.andThen(rebuildWhenOld),
      Effect.andThen(Effect.sleep(betweenLooks)),
      Effect.forever,
      Effect.provide(context),
      Effect.forkIn(scope),
      Effect.asVoid,
      Effect.cached,
    ),
  };
});

export class LumkinBase extends Context.Service<
  LumkinBase,
  {
    readonly use: Effect.Effect<void, never, Scope.Scope>;
    readonly setup: Effect.Effect<Setup>;
    readonly setups: Stream.Stream<Setup>;
    readonly keepReady: Effect.Effect<void>;
  }
>()("lumkin/sandbox/LumkinBase") {
  static readonly layerFrom = (folder: string, smolvm: Wanted | undefined) =>
    Layer.effect(LumkinBase, make(folder, smolvm));

  static readonly layerIn = (folder: string) => LumkinBase.layerFrom(folder, smolvm);
}
