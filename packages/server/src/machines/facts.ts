import { hostname, release } from "node:os";
import { parseEnv } from "node:util";

import { Data, Effect, FileSystem } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { version } from "#version.ts";
import type { Facts } from "./protocol.ts";

export class UnknownPlatform extends Data.TaggedError("UnknownPlatform") {
  override readonly message = `Lumkin doesn't run on ${process.platform} ${process.arch}.`;
}

const orKernel = Effect.orElseSucceed(() => release());

const macosVersion = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return (yield* spawner.string(ChildProcess.make("sw_vers", ["-productVersion"]))).trim();
}).pipe(orKernel);

const linuxVersion = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return parseEnv(yield* fs.readFileString("/etc/os-release"))["PRETTY_NAME"] ?? release();
}).pipe(orKernel);

const systems = {
  darwin: Effect.map(macosVersion, (osVersion) => ({ os: "macos" as const, osVersion })),
  linux: Effect.map(linuxVersion, (osVersion) => ({ os: "linux" as const, osVersion })),
  win32: Effect.succeed({ os: "windows" as const, osVersion: release() }),
};

export const hostName = hostname().replace(/\.local$/, "");

export const facts = Effect.gen(function* () {
  const { arch, platform } = process;

  if (
    (platform !== "darwin" && platform !== "linux" && platform !== "win32") ||
    (arch !== "arm64" && arch !== "x64")
  ) {
    return yield* new UnknownPlatform();
  }

  const system: Effect.Effect<
    Pick<typeof Facts.Type, "os" | "osVersion">,
    never,
    ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
  > = systems[platform];

  return { version, ...(yield* system), arch };
});
