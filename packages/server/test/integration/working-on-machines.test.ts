import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Environment, readAll, run, writeAll } from "#environment/environment.ts";
import { startWorkspace } from "#environment/running.ts";
import { allMachines } from "#machines/machines.ts";
import { removeSandbox, startSandbox, workspaceOn } from "#machines/workspace.ts";
import { lumkin } from "#programs.ts";
import { lumkinBase } from "#snapshots/image.ts";
import {
  beating,
  beatsOnce,
  decode,
  encode,
  leftWithOnly,
  stillBeating,
} from "./environment/suite.ts";
import { passing, TestServer } from "./machine-server.ts";
import { machine } from "./online-machine.ts";

const timeout = Duration.minutes(1);
const maxBytes = 5_000_000;
const longerThanKept = Duration.minutes(6);

const working = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const inside = yield* startWorkspace([...lumkin("workspace"), folder], folder, process.env);
  const optiplex = yield* machine("optiplex", { workspace: inside });
  const workspace = yield* workspaceOn(yield* startSandbox(lumkinBase));

  return { inside, optiplex, workspace };
}).pipe(Effect.provide(NodeServices.layer));

it.live("runs commands and keeps files in a machine's sandbox", () =>
  Effect.gen(function* () {
    const { workspace } = yield* working;
    const large = new Uint8Array(maxBytes).map((_, at) => at % 251);

    yield* Effect.gen(function* () {
      yield* writeAll("project/name.txt", encode("lumkin"));
      expect(
        yield* run("cat name.txt; echo oops >&2; exit 3", { timeout, cwd: "project" }),
      ).toEqual({
        exitCode: 3,
        stdout: "lumkin",
        stderr: "oops\n",
        truncated: false,
        timedOut: false,
      });

      yield* writeAll("large", large);
      expect(yield* workspace.sizeOf("large")).toBe(large.length);
      expect(Buffer.compare(yield* readAll("large", { maxBytes }), large)).toBe(0);

      expect(yield* Effect.flip(workspace.sizeOf("missing.txt"))).toMatchObject({
        reason: "NotFound",
      });
      yield* Effect.flip(
        workspace.writeFile(
          "project/name.txt",
          Stream.concat(Stream.make(encode("half")), Stream.fail("lost")),
        ),
      );
      expect(decode(yield* readAll("project/name.txt", { maxBytes }))).toBe("lumkin");
      yield* TestClock.withLive(leftWithOnly("name.txt", "project"));
    }).pipe(Effect.provideService(Environment, workspace));
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("stops a command on the machine when Lumkin stops, or its time is up", () =>
  Effect.gen(function* () {
    const { inside, workspace } = yield* working;
    const seen = TestClock.withLive(Effect.provideService(stillBeating, Environment, inside));
    const started = TestClock.withLive(Effect.provideService(beatsOnce, Environment, inside));
    const beat = Effect.provideService(run(beating, { timeout }), Environment, workspace);

    const stopped = yield* Effect.forkChild(beat);
    yield* started;
    expect(yield* seen).toBe(true);
    yield* Fiber.interrupt(stopped);
    expect(yield* seen).toBe(false);

    yield* Effect.provideService(run("rm beats", { timeout }), Environment, workspace);
    const late = yield* Effect.forkChild(beat);
    yield* started;
    yield* TestClock.adjust(timeout);
    expect(yield* Fiber.join(late)).toMatchObject({ exitCode: undefined, timedOut: true });
    expect(yield* seen).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

const offline = Effect.repeat(Effect.andThen(passing, allMachines()), {
  until: (all) => all.every(({ online }) => !online),
});
const lost = "The sandbox on optiplex is gone, with every file in it.";

it.live("keeps the same sandbox through a dropped connection", () =>
  Effect.gen(function* () {
    const { inside, optiplex, workspace } = yield* working;
    const list = Effect.provideService(run("ls", { timeout }), Environment, workspace);
    const running = yield* Effect.forkChild(
      Effect.flip(Effect.provideService(run(beating, { timeout }), Environment, workspace)),
    );

    yield* TestClock.withLive(Effect.provideService(beatsOnce, Environment, inside));
    yield* optiplex.leave;
    expect(yield* Fiber.join(running)).toMatchObject({
      _tag: "ExecError",
      message: "Lost the connection to optiplex, so this stopped.",
    });
    expect(
      yield* TestClock.withLive(Effect.provideService(stillBeating, Environment, inside)),
    ).toBe(false);
    yield* offline;

    const waiting = yield* Effect.forkChild(list);
    yield* TestClock.adjust("4 minutes");
    expect(waiting.pollUnsafe()).toBeUndefined();
    yield* optiplex.comeBack;
    yield* passing;
    expect((yield* Fiber.join(waiting)).stdout).toBe("beats\n");

    yield* Effect.repeat(passing, { times: Duration.toSeconds(longerThanKept) });
    expect((yield* list).stdout).toBe("beats\n");
    expect(yield* optiplex.heard).toBe("asked");
    expect(yield* optiplex.asks).toBe(0);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("gives up on a machine that stays away, which deletes the sandbox by itself", () =>
  Effect.gen(function* () {
    const { optiplex, workspace } = yield* working;

    yield* optiplex.leave;
    yield* offline;
    const calls = yield* Effect.forkChild(
      Effect.all(
        [
          Effect.flip(Effect.provideService(run("ls", { timeout }), Environment, workspace)),
          Effect.flip(workspace.sizeOf("beats")),
          Effect.flip(workspace.writeFile("beats", Stream.make(encode("0")))),
          Effect.flip(Stream.runDrain(workspace.readFile("beats"))),
        ],
        { concurrency: "unbounded" },
      ),
    );

    yield* TestClock.adjust("5 minutes");
    expect(new Set((yield* Fiber.join(calls)).map(({ message }) => message))).toEqual(
      new Set([lost]),
    );
    expect(yield* optiplex.heard).toBe("asked");
    expect(yield* optiplex.heard).toBe("deleted");
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("says the sandbox is gone when the machine comes back without it", () =>
  Effect.gen(function* () {
    const { optiplex, workspace } = yield* working;

    yield* optiplex.leave;
    yield* offline;
    yield* optiplex.restart;
    yield* optiplex.comeBack;
    yield* passing;
    expect((yield* Effect.flip(workspace.sizeOf("beats"))).message).toBe(lost);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("keeps a sandbox for five minutes after its last use", () =>
  Effect.gen(function* () {
    const { inside } = yield* working;
    const attic = yield* machine("attic", { workspace: inside, free: 60 });
    const started = yield* startSandbox(lumkinBase);
    const used = Effect.flatMap(workspaceOn(started), ({ writeFile }) =>
      writeFile("name.txt", Stream.make(encode("lumkin"))),
    ).pipe(Effect.scoped);

    expect(started.machine.name).toBe("attic");
    for (const _ of [1, 2, 3]) {
      yield* used;
      yield* TestClock.adjust("4 minutes");
    }
    expect(yield* attic.heard).toBe("asked");
    expect(yield* attic.asks).toBe(0);
    yield* TestClock.adjust("1 minute");
    expect(yield* attic.heard).toBe("deleted");
    expect((yield* Effect.flip(used)).message).toBe(
      "The sandbox on attic is gone, with every file in it.",
    );
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("deletes a sandbox at once when Lumkin removes it", () =>
  Effect.gen(function* () {
    const optiplex = yield* machine("optiplex");
    const started = yield* startSandbox(lumkinBase);

    yield* removeSandbox(started);
    expect(yield* optiplex.heard).toBe("asked");
    expect(yield* optiplex.heard).toBe("deleted");
    yield* optiplex.leave;
    yield* offline;
    yield* removeSandbox(started);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
