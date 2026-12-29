import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Environment, readAll, run, writeAll } from "#environment/environment.ts";
import { startWorkspace } from "#environment/running.ts";
import { openSandbox } from "#machines/choosing.ts";
import { allMachines } from "#machines/machines.ts";
import { workspaceOn } from "#machines/workspace.ts";
import { lumkin } from "#programs.ts";
import { lumkinBase } from "#sandbox/setup.ts";
import { beating, beatsOnce, decode, encode, stillBeating } from "./environment/suite.ts";
import { passing, TestServer } from "./machine-server.ts";
import { machine } from "./online-machine.ts";

const timeout = Duration.minutes(1);
const maxBytes = 5_000_000;

const working = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const inside = yield* startWorkspace([...lumkin("workspace"), folder], folder, process.env);
  const optiplex = yield* machine("optiplex", { workspace: inside });
  const workspace = yield* workspaceOn(yield* openSandbox(lumkinBase));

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
      expect((yield* run("ls -A project", { timeout })).stdout).toBe("name.txt\n");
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

it.live("says which machine went away, instead of waiting for it", () =>
  Effect.gen(function* () {
    const { inside, optiplex, workspace } = yield* working;
    const running = yield* Effect.forkChild(
      Effect.flip(Effect.provideService(run(beating, { timeout }), Environment, workspace)),
    );

    yield* TestClock.withLive(Effect.provideService(beatsOnce, Environment, inside));
    yield* optiplex.leave;

    expect(yield* Fiber.join(running)).toMatchObject({
      _tag: "ExecError",
      message: "optiplex went away.",
    });
    yield* Effect.repeat(Effect.andThen(passing, allMachines()), {
      until: (all) => all.every(({ online }) => !online),
    });
    const afterwards = yield* Effect.all([
      Effect.flip(Effect.provideService(run("ls", { timeout }), Environment, workspace)),
      Effect.flip(workspace.sizeOf("beats")),
      Effect.flip(workspace.writeFile("beats", Stream.make(encode("0")))),
      Effect.flip(Stream.runDrain(workspace.readFile("beats"))),
    ]);

    expect(new Set(afterwards.map(({ message }) => message))).toEqual(
      new Set(["optiplex went away."]),
    );
    expect(
      yield* TestClock.withLive(Effect.provideService(stillBeating, Environment, inside)),
    ).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
