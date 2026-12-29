import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { Context, Duration, Effect, Layer, Schema, Semaphore } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { hasRoomFor } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { smolvm, SmolvmFailed, smolvmIn, smolvmVersion } from "./smolvm.ts";

export const LumkinBaseState = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["absent", "preparing", "ready"]) }),
  Schema.Struct({
    type: Schema.Literal("cannot"),
    why: Schema.Literals(["system", "virtualization", "permission", "room", "failed"]),
  }),
]);
export type LumkinBaseState = typeof LumkinBaseState.Type;

const image = "debian:trixie-slim";
const packages = [
  "ca-certificates",
  "chromium",
  "chromium-sandbox",
  "fonts-liberation",
  "fonts-noto-cjk",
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

const room = 6 * 1000 ** 3;
const longest = Duration.minutes(30);
const name = "lumkin-base";
const kvm = "/dev/kvm";

const cannot = (why: Extract<LumkinBaseState, { type: "cannot" }>["why"]): LumkinBaseState => ({
  type: "cannot",
  why,
});

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const obstacle = async (smolvm: Wanted | undefined) => {
  if (smolvm === undefined) {
    return cannot("system");
  }
  if (process.platform !== "linux") {
    return undefined;
  }
  if (!(await exists(kvm))) {
    return cannot("virtualization");
  }

  return access(kvm, constants.R_OK | constants.W_OK).then(
    () => undefined,
    () => cannot("permission"),
  );
};

const remove = (path: string) => Effect.promise(() => rm(path, { recursive: true, force: true }));

const make = Effect.fnUntraced(function* (folder: string, smolvm: Wanted | undefined) {
  const scope = yield* Effect.scope;
  const context = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner>();
  const bases = join(folder, "bases");
  const base = join(bases, `${name}-${madeFrom}.smolmachine`);
  const building = join(folder, "building");
  const download =
    smolvm === undefined
      ? undefined
      : yield* downloader("SmolVM", smolvmVersion, [smolvm], join(folder, "smolvm"));
  const oneAtATime = yield* Semaphore.make(1);
  let now: LumkinBaseState | undefined;

  const build = Effect.gen(function* () {
    if (download === undefined || (yield* download.finished("machine"))._tag !== "Ready") {
      return yield* new SmolvmFailed({ message: "SmolVM couldn't be downloaded." });
    }
    const run = smolvmIn(join(download.folder, "smolvm", "smolvm"), join(building, "state"));
    const packed = join(building, name);
    const clear = Effect.gen(function* () {
      if (yield* Effect.promise(() => exists(building))) {
        yield* Effect.ignore(run(["machine", "stop"], "--name", name));
        yield* Effect.ignore(run(["machine", "delete"], "--name", name, "--force"));
        yield* remove(building);
      }
    });

    yield* clear;
    yield* Effect.gen(function* () {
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
        await rename(`${packed}.smolmachine`, base);
        for (const other of await readdir(bases)) {
          if (join(bases, other) !== base) {
            await rm(join(bases, other), { force: true });
          }
        }
      });
    }).pipe(Effect.ensuring(clear));
  }).pipe(Effect.timeout(longest), Effect.provide(context));

  const look = Effect.promise(
    async (): Promise<LumkinBaseState> =>
      (await obstacle(smolvm)) ?? { type: (await exists(base)) ? "ready" : "absent" },
  );
  const state = Effect.suspend(() => (now === undefined ? look : Effect.succeed(now)));

  const prepare = Effect.gen(function* () {
    if (now?.type !== "preparing") {
      now = undefined;
    }
    const before = yield* state;

    if (before.type !== "absent") {
      return before;
    }
    yield* Effect.promise(() => mkdir(folder, { recursive: true, mode: 0o700 }));
    if (!(yield* hasRoomFor(folder, room))) {
      return (now = cannot("room"));
    }
    now = { type: "preparing" };
    yield* Effect.logInfo("Building lumkin-base, which this machine's sandboxes start from");
    yield* build.pipe(
      Effect.matchCauseEffect({
        onSuccess: () => {
          now = undefined;

          return Effect.logInfo("Built lumkin-base");
        },
        onFailure: (cause) => {
          now = cannot("failed");

          return Effect.logWarning("Couldn't build lumkin-base", cause);
        },
      }),
      Effect.forkIn(scope),
    );

    return now;
  }).pipe((preparing) => oneAtATime.withPermit(preparing));

  return { state, prepare };
});

export class LumkinBase extends Context.Service<
  LumkinBase,
  {
    readonly state: Effect.Effect<LumkinBaseState>;
    readonly prepare: Effect.Effect<LumkinBaseState>;
  }
>()("lumkin/sandbox/LumkinBase") {
  static readonly layerFrom = (folder: string, smolvm: Wanted | undefined) =>
    Layer.effect(LumkinBase, make(folder, smolvm));

  static readonly layerIn = (folder: string) => LumkinBase.layerFrom(folder, smolvm);
}
