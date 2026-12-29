import { spawnSync } from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Layer, Stream } from "effect";

import { Environment, readAll, run, writeAll } from "#environment/environment.ts";
import { startWorkspace } from "#environment/running.ts";
import { lumkin } from "#programs.ts";
import { beating, beatsOnce, environmentSuite, stillBeating } from "./suite.ts";

const timeout = Duration.minutes(1);

const Inside = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());

  return yield* startWorkspace([...lumkin("workspace"), folder], folder, process.env);
}).pipe(Layer.effect(Environment), Layer.provide(NodeServices.layer));

environmentSuite("inside a sandbox", Inside);

it.live("stops a command when its output is no longer read, along with what it started", () =>
  Effect.gen(function* () {
    const env = yield* Environment;
    const running = yield* Effect.forkChild(Stream.runDrain(env.exec(beating, { timeout })));

    yield* beatsOnce;
    expect(yield* stillBeating).toBe(true);
    yield* Fiber.interrupt(running);

    expect(yield* stillBeating).toBe(false);
  }).pipe(Effect.provide(Inside)),
);

it.live("carries a large file there and back, while a command runs", () =>
  Effect.gen(function* () {
    const env = yield* Environment;
    const large = new Uint8Array(5_000_000).map((_, at) => at % 251);

    yield* Effect.forkChild(Stream.runDrain(env.exec("sleep 30", { timeout })));
    yield* writeAll("large", large);

    expect(yield* env.sizeOf("large")).toBe(large.length);
    expect(Buffer.compare(yield* readAll("large", { maxBytes: large.length }), large)).toBe(0);
  }).pipe(Effect.provide(Inside)),
);

it.live("writes an empty file, and says when a folder is in the way", () =>
  Effect.gen(function* () {
    const env = yield* Environment;

    yield* writeAll("notes/empty", new Uint8Array());
    expect(yield* env.sizeOf("notes/empty")).toBe(0);
    expect(yield* Effect.flip(writeAll("notes", new Uint8Array(1)))).toMatchObject({
      _tag: "FileError",
      path: "notes",
    });
  }).pipe(Effect.provide(Inside)),
);

it.live("says so when the program inside is gone, instead of waiting", () =>
  Effect.gen(function* () {
    const env = yield* Environment;
    const running = yield* Effect.forkChild(Effect.flip(run("sleep 30", { timeout })));

    yield* Effect.ignore(run("kill -9 $PPID", { timeout }));

    expect(yield* Fiber.join(running)).toMatchObject({ message: "It stopped with SIGKILL" });
    expect(yield* Effect.flip(env.sizeOf("plan.txt"))).toMatchObject({
      reason: "Other",
      message: "It stopped with SIGKILL",
    });
    expect(yield* Effect.flip(writeAll("plan.txt", new Uint8Array(1)))).toMatchObject({
      reason: "Other",
    });
  }).pipe(Effect.provide(Inside)),
);

it("ends once nobody can ask it anything", () => {
  const [file, ...args] = lumkin("workspace");

  expect(spawnSync(file, [...args, "."], { input: "", timeout: 30_000 }).status).toBe(0);
});
