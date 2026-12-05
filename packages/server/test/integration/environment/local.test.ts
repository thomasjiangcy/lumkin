import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, FileSystem, Layer, Schedule, Stream } from "effect";

import { Environment, readAll, run } from "#environment/environment.ts";
import * as LocalEnvironment from "#environment/local.ts";
import { decode, environmentSuite } from "./suite.ts";

const timeout = Duration.minutes(1);

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalEnvironment.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

environmentSuite("local", Local);

it.live("stops a command when its output is no longer read, along with what it started", () =>
  Effect.gen(function* () {
    const env = yield* Environment;
    const running = yield* Effect.forkChild(
      Stream.runDrain(env.exec("sleep 30 & echo $! > child; wait", { timeout })),
    );

    yield* readAll("child", { maxBytes: 100 }).pipe(
      Effect.filterOrFail((pid) => decode(pid).endsWith("\n")),
      Effect.retry(Schedule.spaced(Duration.millis(10))),
    );
    yield* Fiber.interrupt(running);

    expect((yield* run("kill -0 $(cat child)", { timeout })).exitCode).not.toBe(0);
  }).pipe(Effect.provide(Local)),
);

it.live("keeps the server's environment variables from commands", () =>
  Effect.gen(function* () {
    const { stdout } = yield* run("env", { timeout });
    // Only names, so that a failure doesn't print the server's API keys.
    const names = stdout.split("\n").map((line) => line.split("=")[0]);

    // Vitest sets this in the server's own environment.
    expect(names).not.toContain("VITEST");
    expect(names).toContain("PATH");
  }).pipe(Effect.provide(Local)),
);
