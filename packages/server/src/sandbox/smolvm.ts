import { join } from "node:path";

import { Data, Effect, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import type { Wanted } from "#downloads.ts";

export const smolvmVersion = "1.46.2";

const builds: Readonly<Record<string, Pick<Wanted, "checksum" | "size"> & { file: string }>> = {
  "darwin-arm64": {
    file: `smolvm-${smolvmVersion}-darwin-arm64.tar.gz`,
    checksum: "1b2edef667c09d02f6f7e58b2e22f8ea21f80c8122d12c2c788ad8eed141e3d8",
    size: 48_779_821,
  },
  "linux-x64": {
    file: `smolvm-${smolvmVersion}-linux-x86_64.tar.gz`,
    checksum: "4e252cf0950edb6aecf8015f02f0b7b513ca631b2a490722a677cb59dd09af3d",
    size: 60_102_367,
  },
  "linux-arm64": {
    file: `smolvm-${smolvmVersion}-linux-arm64.tar.gz`,
    checksum: "e0ee1540c4a3bdcfc4f6a8a22304c81e093acbb0e0d6d7c07d9f6c7c5cb6f824",
    size: 57_481_633,
  },
};

const build = builds[`${process.platform}-${process.arch}`];

export const smolvm: Wanted | undefined =
  build === undefined
    ? undefined
    : {
        url: `https://github.com/smol-machines/smolvm/releases/download/v${smolvmVersion}/${build.file}`,
        name: "smolvm",
        checksum: build.checksum,
        size: build.size,
        packed: "tar.gz",
        strip: 1,
      };

export const smolvmFolder = (folder: string) => join(folder, "smolvm");

export const programIn = (folder: string, version = smolvmVersion) =>
  join(smolvmFolder(folder), version, "smolvm", "smolvm");

export class SmolvmFailed extends Data.TaggedError("SmolvmFailed")<{
  readonly message: string;
}> {}

export const smolvmIn = (
  program: string,
  state: string,
  env: Readonly<Record<string, string>> = {},
) =>
  Effect.fn("sandbox.smolvm")(
    function* (command: readonly [string, string], ...args: ReadonlyArray<string>) {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(program, [...command, "--state-dir", state, ...args], {
          stdin: "ignore",
          env,
          extendEnv: true,
        }),
      );
      const said = yield* Stream.mkString(Stream.decodeText(handle.all));

      if ((yield* handle.exitCode) !== 0) {
        return yield* new SmolvmFailed({
          message: `smolvm ${command.join(" ")} said: ${said.trim().slice(-2000)}`,
        });
      }
    },
    Effect.scoped,
    Effect.catchTag("PlatformError", ({ message }) => new SmolvmFailed({ message })),
  );
