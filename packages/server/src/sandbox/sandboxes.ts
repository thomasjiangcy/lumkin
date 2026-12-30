import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";

import { Context, Duration, Effect, Layer, Schema, Scope, Semaphore } from "effect";
import { ChildProcessSpawner } from "effect/process";

import type { RunningBrowser } from "#browser/rpcs.ts";
import { type Browser, startBrowser } from "#browser/running.ts";
import { hasRoomFor } from "#disk.ts";
import { Stopped } from "#programs.ts";
import { baseIn, LumkinBase } from "./lumkin-base.ts";
import { insideFolder } from "./lumkin-inside.ts";
import { programIn, smolvmIn, smolvmVersion } from "./smolvm.ts";

const names = ["sandbox-1", "sandbox-2", "sandbox-3", "sandbox-4"];
const megabytes = 4096;
const memory = megabytes * 1024 ** 2;
const disk = 5 * 1000 ** 3;
const mostProcessors = 4;
const longestErasing = Duration.seconds(30);

const display = ":1";
const startInside = [
  `Xvfb ${display} -screen 0 1280x987x24 -noreset -nolisten tcp > /dev/null 2>&1 &`,
  `until xset -display ${display} q > /dev/null 2>&1; do sleep 0.05; done`,
  `DISPLAY=${display} openbox > /dev/null 2>&1 &`,
  "exec /lumkin/lumkin browser",
].join("\n");
const inside = {
  type: "own",
  launch: {
    runtime: "/home/browser/lumkin",
    executable: "/usr/bin/chromium",
    folder: "/tmp",
    alsoReach: [],
    display,
    mostMemory: 3 * 1024 ** 3,
  },
} satisfies RunningBrowser;

export class SandboxRefused extends Schema.TaggedError<SandboxRefused>()("SandboxRefused", {
  why: Schema.Literals(["not-ready", "full", "failed"]),
  message: Schema.String,
}) {}

const make = Effect.fnUntraced(function* (folder: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { state: setup, use } = yield* LumkinBase;
  const running = join(folder, "running");
  const runAs = (version: string) => smolvmIn(programIn(folder, version), join(running, version));
  const run = runAs(smolvmVersion);
  const oneAtATime = yield* Semaphore.make(1);
  const free = new Set(names);
  const browsers = new Map<string, Effect.Effect<Browser, Stopped>>();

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
    if ((yield* setup).type !== "ready" || !(yield* hasRoomFor(folder, disk))) {
      return 0;
    }
    const taken = names.length - free.size;

    return Math.max(0, Math.min(free.size, Math.floor(process.availableMemory() / memory) - taken));
  });

  const take = Effect.gen(function* () {
    if ((yield* setup).type !== "ready") {
      return yield* new SandboxRefused({ why: "not-ready", message: "It isn't set up yet." });
    }
    const [name] = free;

    if (name === undefined || (yield* room) === 0) {
      return yield* new SandboxRefused({ why: "full", message: "It has no room for another." });
    }
    free.delete(name);

    return name;
  }).pipe((taking) => oneAtATime.withPermit(taking));

  const open = Effect.gen(function* () {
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
      "sleep",
      "infinity",
    );
    yield* run(["machine", "start"], "--name", name);
    const id = randomUUID();
    const scope = yield* Effect.scope;
    const browser = yield* Effect.cached(
      Scope.provide(
        startBrowser(
          [
            programIn(folder),
            "machine",
            "exec",
            "--state-dir",
            join(running, smolvmVersion),
            "--name",
            name,
            "-i",
            "-u",
            "browser",
            "-e",
            "HOME=/home/browser",
            "--",
            "sh",
            "-c",
            startInside,
          ],
          inside,
          process.env,
        ),
        scope,
      ),
    );

    yield* Effect.acquireRelease(
      Effect.sync(() => browsers.set(id, browser)),
      () => Effect.sync(() => browsers.delete(id)),
    );

    return id;
  }).pipe(
    Effect.catchTag("SmolvmFailed", ({ message }) =>
      Effect.fail(new SandboxRefused({ why: "failed", message })),
    ),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );

  if (existsSync(running)) {
    yield* clear;
  }

  return {
    room,
    open,
    browserIn: (id: string) =>
      browsers.get(id) ?? Effect.fail(new Stopped({ message: "That sandbox is gone." })),
  };
});

export class Sandboxes extends Context.Service<
  Sandboxes,
  {
    readonly room: Effect.Effect<number>;
    readonly open: Effect.Effect<string, SandboxRefused, Scope.Scope>;
    readonly browserIn: (id: string) => Effect.Effect<Browser, Stopped>;
  }
>()("lumkin/sandbox/Sandboxes") {
  static readonly layerIn = (folder: string) => Layer.effect(Sandboxes, make(folder));
}
