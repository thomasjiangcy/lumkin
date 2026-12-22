import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Layer, Stream } from "effect";

import { Environment, run } from "#environment/environment.ts";
import * as LocalEnvironment from "#environment/local.ts";
import { beating, beatsOnce, environmentSuite, stillBeating } from "./suite.ts";

const timeout = Duration.minutes(1);

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalEnvironment.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

environmentSuite("local", Local);

it.live("stops a command when its output is no longer read, along with what it started", () =>
  Effect.gen(function* () {
    const env = yield* Environment;
    const running = yield* Effect.forkChild(Stream.runDrain(env.exec(beating, { timeout })));

    yield* beatsOnce;
    expect(yield* stillBeating).toBe(true);
    yield* Fiber.interrupt(running);

    expect(yield* stillBeating).toBe(false);
  }).pipe(Effect.provide(Local)),
);

it.live("keeps the server's environment variables from commands", () =>
  Effect.gen(function* () {
    const { stdout } = yield* run("env", { timeout });
    const names = stdout.split("\n").map((line) => line.split("=")[0]);

    expect(names).not.toContain("VITEST");
    expect(names).toContain("PATH");
  }).pipe(Effect.provide(Local)),
);
