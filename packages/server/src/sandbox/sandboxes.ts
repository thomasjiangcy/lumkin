import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";

import { Context, Duration, Effect, Layer, Schema, Scope, Semaphore } from "effect";
import { ChildProcessSpawner } from "effect/process";

import type { Browser } from "#browser/running.ts";
import { hasRoomFor } from "#disk.ts";
import type { Environment } from "#environment/environment.ts";
import { Stopped } from "#programs.ts";
import { lumkinBase } from "#snapshots/image.ts";
import { browserInside } from "./browser-inside.ts";
import { baseIn, LumkinBase } from "./lumkin-base.ts";
import { type Asked, type Keeping, keeping } from "./keeping.ts";
import { insideFolder } from "./lumkin-inside.ts";
import { canStart } from "./setup.ts";
import { programIn, smolvmIn, smolvmVersion } from "./smolvm.ts";
import { workspaceInside } from "./workspace-inside.ts";

const names = ["sandbox-1", "sandbox-2", "sandbox-3", "sandbox-4"];
const megabytes = 4096;
const memory = megabytes * 1024 ** 2;
const disk = 5 * 1000 ** 3;
const mostProcessors = 4;
const longestErasing = Duration.seconds(30);
const withoutIpv6 = "echo 1 > /proc/sys/net/ipv6/conf/eth0/disable_ipv6; exec sleep infinity";

export class SandboxRefused extends Schema.TaggedError<SandboxRefused>()("SandboxRefused", {
  why: Schema.Literals(["not-ready", "full", "failed"]),
  message: Schema.String,
}) {}

type Inside = {
  readonly browser: Effect.Effect<Browser, Stopped>;
  readonly workspace: Effect.Effect<typeof Environment.Service>;
};

const make = Effect.fnUntraced(function* (folder: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { setup, use } = yield* LumkinBase;
  const running = join(folder, "running");
  const runAs = (version: string) => smolvmIn(programIn(folder, version), join(running, version));
  const run = runAs(smolvmVersion);
  const oneAtATime = yield* Semaphore.make(1);
  const free = new Set(names);
  const opened = new Map<string, Inside>();

  const erase = Effect.fnUntraced(function* (name: string, version = smolvmVersion) {
    const run = runAs(version);

    yield* Effect.ignore(run(["machine", "stop"], "--name", name));
    yield* Effect.ignore(run(["machine", "delete"], "--name", name, "--force"));
  }, Effect.timeoutOption(longestErasing));

  const clear = Effect.gen(function* () {
    const versions = yield* Effect.promise(() => readdir(running));
    const left = versions.flatMap((version) => names.map((name) => ({ name, version })));

    yield* Effect.forEach(left, ({ name, version }) => erase(name, version), {
      concurrency: "unbounded",
      discard: true,
    });
    yield* Effect.promise(() => rm(running, { recursive: true, force: true }));
  });

  const room = Effect.gen(function* () {
    if (!canStart(yield* setup, lumkinBase) || !(yield* hasRoomFor(folder, disk))) {
      return 0;
    }
    const taken = names.length - free.size;

    return Math.max(0, Math.min(free.size, Math.floor(process.availableMemory() / memory) - taken));
  });

  const take = Effect.gen(function* () {
    const [name] = free;

    if (name === undefined || (yield* room) === 0) {
      return yield* new SandboxRefused({ why: "full", message: "It has no room for another." });
    }
    free.delete(name);

    return name;
  }).pipe((taking) => oneAtATime.withPermit(taking));

  const open = Effect.fnUntraced(
    function* ({ id, snapshot }: Asked) {
      if (snapshot !== lumkinBase.id || !canStart(yield* setup, lumkinBase)) {
        return yield* new SandboxRefused({
          why: "not-ready",
          message: "It doesn't have that snapshot ready.",
        });
      }
      const name = yield* Effect.acquireRelease(take, (name) => Effect.sync(() => free.add(name)));

      yield* use;
      yield* Effect.addFinalizer(() => erase(name));
      yield* Effect.promise(() => mkdir(join(running, smolvmVersion), { recursive: true }));
      yield* erase(name);
      yield* run(
        ["machine", "create"],
        "--name",
        name,
        "--from",
        baseIn(folder),
        "--cpus",
        String(Math.min(mostProcessors, availableParallelism())),
        "--mem",
        String(megabytes),
        "--shm-size",
        "1g",
        "--disk-durability",
        "deferred",
        "--net",
        "--net-backend",
        "virtio-net",
        "--block-private",
        "--volume",
        `${insideFolder(folder)}:/lumkin:ro`,
        "--",
        "sh",
        "-c",
        withoutIpv6,
      );
      yield* run(["machine", "start"], "--name", name);
      const scope = yield* Effect.scope;
      const shell = (as: ReadonlyArray<string>, script: string) =>
        [
          programIn(folder),
          "machine",
          "exec",
          "--state-dir",
          join(running, smolvmVersion),
          "--name",
          name,
          "-i",
          ...as,
          "--",
          "sh",
          "-c",
          script,
        ] as const;
      const inside: Inside = {
        browser: yield* Effect.cached(Scope.provide(browserInside(shell), scope)),
        workspace: yield* Effect.cached(Scope.provide(workspaceInside(shell), scope)),
      };

      yield* Effect.acquireRelease(
        Effect.sync(() => opened.set(id, inside)),
        () => Effect.sync(() => opened.delete(id)),
      );
    },
    Effect.catchTag("SmolvmFailed", ({ message }) =>
      Effect.fail(new SandboxRefused({ why: "failed", message })),
    ),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );

  if (existsSync(running)) {
    yield* clear;
  }

  const insideOf = (id: string) =>
    Effect.suspend(() => {
      const inside = opened.get(id);

      return inside === undefined
        ? Effect.fail(new Stopped({ message: "That sandbox is gone." }))
        : Effect.succeed(inside);
    });

  return {
    room,
    open,
    ...(yield* keeping(open)),
    browserIn: (id: string) => Effect.flatMap(insideOf(id), ({ browser }) => browser),
    workspaceIn: (id: string) => Effect.flatMap(insideOf(id), ({ workspace }) => workspace),
  };
});

export class Sandboxes extends Context.Service<
  Sandboxes,
  {
    readonly room: Effect.Effect<number>;
    readonly open: (asked: Asked) => Effect.Effect<void, SandboxRefused, Scope.Scope>;
    readonly browserIn: (id: string) => Effect.Effect<Browser, Stopped>;
    readonly workspaceIn: (id: string) => Effect.Effect<typeof Environment.Service, Stopped>;
  } & Keeping<SandboxRefused>
>()("lumkin/sandbox/Sandboxes") {
  static readonly layerIn = (folder: string) => Layer.effect(Sandboxes, make(folder));
}
