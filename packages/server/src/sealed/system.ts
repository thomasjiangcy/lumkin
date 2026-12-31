import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  type FileSystem,
  Layer,
  Option,
  Queue,
  type Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { flush, hasRoomFor, spaceUsed } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { keepFresh } from "#keep-fresh.ts";
import type { Command } from "#programs.ts";
import { workspaceFolder } from "#sandbox/workspace-inside.ts";
import {
  failedWith,
  type Image,
  type ImageState,
  isReady,
  lumkinWorkspace,
  withAttempt,
} from "#snapshots/image.ts";
import { type Extras, noExtras } from "#snapshots/packages.ts";
import type { ServerImage } from "#snapshots/server-image.ts";
import { whyBlocked } from "./blocked.ts";
import { debian, debianVersion } from "./debian.ts";
import { gvisor, gvisorVersion, runscIn } from "./gvisor.ts";
import { diskFills } from "./limits.ts";
import { officePackages, officePrograms, type Programs } from "./office.ts";
import { passtIn } from "./passt.ts";
import { lumkinInside, programInside } from "./program-inside.ts";
import { type Inside, sealed } from "./sealed.ts";

const packages = [
  "ca-certificates",
  "curl",
  "file",
  "jq",
  "less",
  "libatomic1",
  "poppler-utils",
  "procps",
  "python3",
  "python3-pip",
  "python-is-python3",
  "python3-venv",
  "tzdata",
  "unzip",
  "xz-utils",
  "zip",
  ...officePackages,
];
const within = "/lumkin";
const made = "made";
const pipSettings = String.raw`[global]\nbreak-system-packages = true\nroot-user-action = ignore\n`;
const aptSettings = String.raw`APT::Sandbox::User "root";\n`;
const recipeFor = (packages: ReadonlyArray<string>, install: ReadonlyArray<string>) =>
  [
    "set -eo pipefail",
    "export DEBIAN_FRONTEND=noninteractive",
    "options=(-y -qq --no-install-recommends -o Dpkg::Options::=--force-unsafe-io)",
    "apt-get update -qq",
    'apt-get upgrade "${options[@]}"',
    `apt-get install "\${options[@]}" ${packages.join(" ")}`,
    `printf '${pipSettings}' > /etc/pip.conf`,
    `printf '${aptSettings}' > /etc/apt/apt.conf.d/sandbox`,
    ...install,
    "apt-get clean",
    "rm -rf /var/lib/apt/lists/*",
    `mkdir ${within}/${made}${workspaceFolder}`,
    `tar -C / --one-file-system --exclude=.${within} -cf - . | tar -C ${within}/${made} --no-same-owner -xf -`,
  ].join("\n");

export const env = {
  PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
  HOME: "/root",
  LANG: "C.UTF-8",
};

const recipeHash = (recipe: string) =>
  createHash("sha256").update([debianVersion, recipe].join("\n")).digest("hex").slice(0, 12);

const madeFrom = (packages: ReadonlyArray<string>, install: ReadonlyArray<string>) =>
  recipeHash(recipeFor(packages, install));

const format = "1";

export const systemOf = (
  packages: ReadonlyArray<string>,
  time: number,
  install: ReadonlyArray<string> = [],
) => [format, madeFrom(packages, install), time].join("-");

const partsOf = (system: string) => {
  const [format = "", recipe = "", time] = system.split("-");

  return { format, recipe, time: Number(time) };
};

const noPrograms: Programs = { names: [], install: [] };
const what = "the system commands run in";
const room = 2.5 * 1000 ** 3;
const longest = Duration.minutes(30);
const opensWithin = Duration.seconds(30);
const startsWithin = Duration.minutes(1);
const triesFor = Duration.minutes(2);
const longestReason = 500;

const gigabytes = (bytes: number) => `${(bytes / 1000 ** 3).toFixed(1)} GB`;

const whyNotReady = (state: ImageState | undefined) => {
  switch (state?.type) {
    case "failed":
      return `The system for commands couldn't be prepared: ${state.because}`;
    case "no-room":
      return "There isn't enough room on the server's disk for the system for commands.";
    default:
      return "The system for commands is still being prepared. Try again in a few minutes.";
  }
};

export class CantOpen extends Data.TaggedError("CantOpen")<{ readonly message: string }> {}

export class NotSealed extends Data.TaggedError("NotSealed")<{ readonly message: string }> {}

export const running = Effect.fnUntraced(
  function* ([program, ...args]: Command) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(program, args, {
        env: { PATH: process.env["PATH"] },
        extendEnv: false,
        killSignal: "SIGKILL",
        stdin: "ignore",
      }),
    );
    const said = yield* Stream.mkString(Stream.decodeText(handle.all));

    if ((yield* handle.exitCode) !== 0) {
      return yield* new NotSealed({ message: said.trim() });
    }
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", ({ message }) => new NotSealed({ message })),
);

const fetched = Effect.fnUntraced(function* (
  name: string,
  version: string,
  file: Wanted | undefined,
  directory: string,
) {
  if (file === undefined) {
    return yield* new NotSealed({ message: `There's no ${name} for this server.` });
  }
  const { finished, folder } = yield* downloader(name, version, [file], directory);
  const ended = yield* finished("server");

  if (ended._tag !== "Ready") {
    const why = ended._tag === "Failed" ? ` ${ended.message}` : "";

    return yield* new NotSealed({ message: `Couldn't download ${name}.${why}` });
  }

  return folder;
}, Effect.scoped);

const remove = (path: string) => Effect.promise(() => rm(path, { recursive: true, force: true }));

const sealWith = Effect.fnUntraced(function* (
  folder: string,
  runsc: string,
  inside: Inside,
  command: Command,
) {
  const programs = yield* Effect.promise(() => passtIn(folder));

  return yield* sealed({ runsc, ...programs }, join(folder, "running"), inside, command);
});

const tryOpening = Effect.fn("sealed.tryOpening")(
  function* (folder: string, runsc: string) {
    const inside = { root: dirname(runsc), within, shared: [], cwd: "/", env };

    yield* running(yield* sealWith(folder, runsc, inside, [`/${basename(runsc)}`, "--version"]));
  },
  Effect.scoped,
  Effect.timeoutOrElse({
    duration: opensWithin,
    orElse: () => new NotSealed({ message: "one didn't open in time." }),
  }),
  Effect.catchTag("NotSealed", ({ message }) =>
    Effect.flatMap(
      Effect.promise(() => whyBlocked(message.slice(-longestReason))),
      (message) => new CantOpen({ message }),
    ),
  ),
);

const tryStarting = Effect.fn("sealed.tryStarting")(
  function* (folder: string, runsc: string, root: string) {
    const inside = { root, within: workspaceFolder, shared: programInside, cwd: "/", env };
    const start = lumkinInside(workspaceFolder, "version").join(" ");

    yield* running(yield* sealWith(folder, runsc, inside, ["/bin/sh", "-c", start]));
  },
  Effect.scoped,
  Effect.timeoutOrElse({
    duration: startsWithin,
    orElse: () => new NotSealed({ message: "It didn't start in time." }),
  }),
  Effect.mapError(
    ({ message }) => new NotSealed({ message: `Lumkin can't start in the new one. ${message}` }),
  ),
);

const gvisorIn = (folder: string, wanted: Wanted | undefined) =>
  Effect.map(fetched("gVisor", gvisorVersion, wanted, join(folder, "gvisor")), runscIn);

export const checkCanSeal = Effect.fn("sealed.check")(function* (folder: string, wanted = gvisor) {
  const apart = join(folder, "checking");

  yield* Effect.acquireRelease(
    Effect.andThen(
      remove(apart),
      Effect.promise(() => mkdir(apart, { recursive: true, mode: 0o700 })),
    ),
    () => remove(apart),
  );
  yield* tryOpening(apart, yield* gvisorIn(apart, wanted));
}, Effect.scoped);

const make = Effect.fnUntraced(function* (folder: string, wanted: Pieces) {
  const scope = yield* Effect.scope;
  const context = yield* Effect.context<
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
  >();
  const { packages, programs = noPrograms, extras = noExtras, mostSize = 2.7 * 1000 ** 3 } = wanted;
  const wantedNow = Effect.map(extras.now, (names) => [
    ...packages,
    ...names.filter((name) => !packages.includes(name)),
  ]);
  const changed = yield* Queue.sliding<void>(1);
  const systems = join(folder, "systems");
  const building = join(folder, "building");
  const held = new Map<string, number>();
  const latest = yield* SubscriptionRef.make<ReadonlyArray<Image> | undefined>(undefined);
  let current: { readonly runsc: string; readonly system: string } | undefined;

  const built = Effect.promise(() => readdir(systems).catch((): Array<string> => []));

  const imageOf = (recipe: string, state: ImageState): Image => ({
    snapshot: lumkinWorkspace.id,
    format: "folder",
    arch: process.arch,
    recipe,
    state,
  });

  const attempt = (packages: ReadonlyArray<string>, state: ImageState) =>
    SubscriptionRef.update(latest, (images = []) =>
      withAttempt(images, imageOf(madeFrom(packages, programs.install), state)),
    );

  const forgetAttempts = SubscriptionRef.update(latest, (images) => images?.filter(isReady));

  const use = Effect.fnUntraced(function* (runsc: string, system: string, size: number | null) {
    const { recipe, time } = partsOf(system);

    current = { runsc, system };
    yield* removeUnused;

    yield* SubscriptionRef.set(latest, [imageOf(recipe, { type: "ready", builtAt: time, size })]);
  });

  const newest = Effect.map(built, (all) =>
    all
      .filter((system) => partsOf(system).format === format)
      .toSorted((one, other) => partsOf(one).time - partsOf(other).time)
      .at(-1),
  );

  const removeUnused = Effect.gen(function* () {
    for (const system of yield* built) {
      if (system !== current?.system && !held.has(system)) {
        yield* remove(join(systems, system));
      }
    }
  });

  const build = Effect.fnUntraced(
    function* (packages: ReadonlyArray<string>) {
      const runsc = yield* gvisorIn(folder, wanted.gvisor);

      yield* tryOpening(folder, runsc);
      const start = yield* fetched(
        "Debian",
        debianVersion,
        wanted.debian,
        join(building, "debian"),
      );
      const result = join(building, made);

      yield* Effect.promise(() => mkdir(result));
      yield* Effect.scoped(
        Effect.flatMap(
          sealWith(
            folder,
            runsc,
            {
              root: join(start, "debian"),
              within,
              shared: [{ folder: result, as: made, writes: true }],
              cwd: "/",
              env,
            },
            ["/bin/bash", "-c", recipeFor(packages, programs.install)],
          ),
          running,
        ),
      ).pipe(
        Effect.raceFirst(diskFills(folder)),
        Effect.catchTag("Stopped", () => new NotSealed({ message: "The disk got too full." })),
      );
      const size = yield* Effect.promise(() => spaceUsed(result));

      if (size !== null && size > mostSize) {
        return yield* new NotSealed({
          message: `It would take ${gigabytes(size)}, and the most it can take is ${gigabytes(mostSize)}.`,
        });
      }
      yield* tryStarting(folder, runsc, result);
      const system = systemOf(packages, yield* Clock.currentTimeMillis, programs.install);

      yield* Effect.promise(async () => {
        await flush(result);
        await mkdir(systems, { recursive: true });
        await rename(result, join(systems, system));
      });
      yield* use(runsc, system, size);
    },
    Effect.timeout(longest),
    Effect.ensuring(remove(building)),
  );

  const buildAgain = Effect.flatMap(wantedNow, (packages) =>
    attempt(packages, { type: "building" }).pipe(
      Effect.andThen(build(packages)),
      Effect.tapCause((cause) => attempt(packages, failedWith(cause))),
    ),
  );

  const setUp = Effect.gen(function* () {
    const system = yield* newest;

    yield* remove(building);
    if (system !== undefined) {
      const runsc = yield* gvisorIn(folder, wanted.gvisor);

      yield* tryOpening(folder, runsc);
      yield* use(runsc, system, yield* Effect.promise(() => spaceUsed(join(systems, system))));
    } else {
      yield* Effect.promise(() => mkdir(folder, { recursive: true, mode: 0o700 }));
      if (!(yield* hasRoomFor(folder, room))) {
        yield* attempt(packages, { type: "no-room" });

        return false;
      }
      yield* attempt(packages, { type: "building" });
      yield* Effect.logInfo(`Building ${what}`);
      yield* build(packages);
      yield* Effect.logInfo(`Built ${what}`);
    }

    return true;
  }).pipe(
    Effect.catchCause((cause) =>
      attempt(packages, failedWith(cause)).pipe(
        Effect.andThen(Effect.logWarning(`Couldn't build ${what}. Trying again later.`, cause)),
        Effect.as(false),
      ),
    ),
  );

  const hold = Effect.acquireRelease(
    Effect.suspend(() => {
      if (current === undefined) {
        return Effect.flatMap(SubscriptionRef.get(latest), (images) =>
          Effect.fail(new NotSealed({ message: whyNotReady(images?.[0]?.state) })),
        );
      }
      held.set(current.system, (held.get(current.system) ?? 0) + 1);

      return Effect.succeed(current);
    }),
    ({ system }) => {
      const others = (held.get(system) ?? 1) - 1;

      if (others > 0) {
        held.set(system, others);

        return Effect.void;
      }
      held.delete(system);

      return removeUnused;
    },
  );

  const seal = Effect.fn("sealed.seal")(function* (inside: Omit<Inside, "root">, command: Command) {
    const { runsc, system } = yield* hold;

    return yield* sealWith(folder, runsc, { ...inside, root: join(systems, system) }, command);
  });

  const tryAdding = Effect.fn("sealed.tryAdding")(
    function* (names: ReadonlyArray<string>) {
      const install = "apt-get install --simulate --no-install-recommends -qq";

      yield* running(
        yield* seal({ within: workspaceFolder, shared: [], cwd: "/", env }, [
          "/bin/sh",
          "-c",
          `apt-get update -qq && ${install} ${names.join(" ")}`,
        ]),
      );
    },
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: triesFor,
      orElse: () => new NotSealed({ message: "Debian's list of packages didn't load in time." }),
    }),
    Effect.mapError(({ message }) => new NotSealed({ message: message.slice(-longestReason) })),
    Effect.provide(context),
  );

  const settled = Effect.flatMap(wantedNow, (packages) =>
    SubscriptionRef.changes(latest).pipe(
      Stream.map((images = []) =>
        images.findLast(({ recipe }) => recipe === madeFrom(packages, programs.install)),
      ),
      Stream.filter((image) => image !== undefined),
      Stream.map(({ state }) => state),
      Stream.filter(({ type }) => type !== "building"),
      Stream.runHead,
      Effect.flatMap(Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })),
    ),
  );

  const newFolder = Effect.acquireRelease(
    Effect.promise(async () => {
      const apart = join(folder, "running", randomUUID());

      await mkdir(apart, { recursive: true, mode: 0o700 });

      return apart;
    }),
    remove,
  );

  yield* remove(join(folder, "running"));
  yield* extras.changes.pipe(
    Stream.drop(1),
    Stream.runForEach(() => Queue.offer(changed, undefined)),
    Effect.forkScoped,
  );

  return {
    images: Stream.filter(SubscriptionRef.changes(latest), (images) => images !== undefined),
    seal,
    newFolder,
    serverImage: { comesWith: [...packages, ...programs.names], tryAdding, settled },
    keepReady: yield* keepFresh({
      what,
      setUp,
      builtAt: Effect.zipWith(newest, wantedNow, (system = "", packages) =>
        partsOf(system).recipe === madeFrom(packages, programs.install) ? partsOf(system).time : 0,
      ),
      hasRoom: Effect.flatMap(hasRoomFor(folder, room), (hasRoom) =>
        hasRoom
          ? Effect.succeed(true)
          : Effect.flatMap(wantedNow, (packages) =>
              Effect.as(attempt(packages, { type: "no-room" }), false),
            ),
      ),
      build: buildAgain,
      changed: Effect.andThen(Queue.take(changed), forgetAttempts),
    }).pipe(Effect.provide(context), Effect.forkIn(scope), Effect.asVoid, Effect.cached),
  };
});

type Pieces = {
  readonly gvisor: Wanted | undefined;
  readonly debian: Wanted | undefined;
  readonly packages: ReadonlyArray<string>;
  readonly programs?: Programs;
  readonly extras?: Extras;
  readonly mostSize?: number;
};

export class SealedSystem extends Context.Service<
  SealedSystem,
  {
    readonly images: Stream.Stream<ReadonlyArray<Image>>;
    readonly seal: (
      inside: Omit<Inside, "root">,
      command: Command,
    ) => Effect.Effect<Command, NotSealed, Scope.Scope>;
    readonly newFolder: Effect.Effect<string, never, Scope.Scope>;
    readonly serverImage: ServerImage;
    readonly keepReady: Effect.Effect<void>;
  }
>()("lumkin/sealed/SealedSystem") {
  static readonly layerFrom = (folder: string, pieces: Pieces) =>
    Layer.effect(SealedSystem, make(folder, pieces));

  static readonly layerIn = (folder: string, extras: Extras) =>
    SealedSystem.layerFrom(folder, {
      gvisor,
      debian,
      packages,
      programs: officePrograms,
      extras,
    });
}
