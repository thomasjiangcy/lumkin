import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import {
  Context,
  Duration,
  Effect,
  type FileSystem,
  Layer,
  type Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { flush, hasRoomFor, spaceUsed } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { keepFresh } from "#keep-fresh.ts";
import {
  failedWith,
  type Image,
  type ImageState,
  lumkinBase,
  withAttempt,
} from "#snapshots/image.ts";
import { bringInside, bringVoxl, hasInside, removeOlderInside } from "./lumkin-inside.ts";
import { canStart, type Setup, type WhyNot } from "./setup.ts";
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
  "libopus0",
  "libx264-164",
  "libyuv0",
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
const mostUsers = 1000;
const { name, os } = lumkinBase;
const kvm = "/dev/kvm";

const imageIn = (state: ImageState): Image => ({
  snapshot: lumkinBase.id,
  format: "smolmachine",
  arch: process.arch,
  recipe: madeFrom,
  state,
});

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

type Found = { readonly obstacle: WhyNot | undefined; readonly images: ReadonlyArray<Image> };

const setupFrom = ({ obstacle, images }: Found): Setup => {
  const kind = { os, arch: process.arch };

  return {
    runs: [
      obstacle === undefined ? { ...kind, can: true } : { ...kind, can: false, why: obstacle },
    ],
    images,
  };
};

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

  const ready = async () => {
    if (!(await exists(base)) || !(await hasInside(folder))) {
      return [];
    }
    const builtAt = Math.round((await stat(base)).mtimeMs);

    return [imageIn({ type: "ready", builtAt, size: await spaceUsed(base) })];
  };

  const look = Effect.promise(async (): Promise<Found> => ({
    obstacle: await obstacle(smolvm),
    images: await ready(),
  }));

  const latest = yield* SubscriptionRef.make(yield* look);
  const lookAgain = Effect.tap(look, (found) => SubscriptionRef.set(latest, found));
  const attempt = (state: ImageState) =>
    SubscriptionRef.update(latest, ({ obstacle, images }) => ({
      obstacle,
      images: withAttempt(images, imageIn(state)),
    }));
  const buildAgain = attempt({ type: "building" }).pipe(
    Effect.andThen(build),
    Effect.andThen(lookAgain),
    Effect.tapCause((cause) => attempt(failedWith(cause))),
  );

  const setUp = Effect.gen(function* () {
    const found = yield* look;

    if (found.obstacle !== undefined) {
      return yield* SubscriptionRef.set(latest, found);
    }
    yield* clear;
    if (found.images.length === 0) {
      yield* Effect.promise(() => mkdir(folder, { recursive: true, mode: 0o700 }));
      const hasBase = yield* Effect.promise(() => exists(base));

      if (!(yield* hasRoomFor(folder, hasBase ? roomForLumkin : room))) {
        return yield* attempt({ type: "no-room" });
      }
      yield* attempt({ type: "building" });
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
    yield* lookAgain;
    yield* bringVoxl(folder);
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.andThen(
        attempt(failedWith(cause)),
        Effect.logWarning("Couldn't build lumkin-base. Trying again later.", cause),
      ),
    ),
    Effect.andThen(SubscriptionRef.get(latest)),
  );

  const kept = keepFresh({
    what: name,
    setUp: Effect.map(setUp, (found) => canStart(setupFrom(found), lumkinBase)),
    builtAt: Effect.promise(async () => (await stat(base)).mtimeMs),
    hasRoom: hasRoomFor(folder, room),
    build: buildAgain,
  });

  return {
    use: Effect.asVoid(Effect.acquireRelease(users.take(1), () => users.release(1))),
    setup: Effect.map(SubscriptionRef.get(latest), setupFrom),
    setups: Stream.map(Stream.changes(SubscriptionRef.changes(latest)), setupFrom),
    keepReady: yield* kept.pipe(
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
