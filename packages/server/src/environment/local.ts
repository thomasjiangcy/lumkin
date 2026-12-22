import {
  Config,
  Data,
  Deferred,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Random,
  Sink,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  Environment,
  ExecError,
  type ExecOptions,
  type ExecOutput,
  FileError,
} from "./environment.ts";
import { jailFor } from "./jail.ts";

const killAfter = Duration.seconds(2);
const drainFor = Duration.seconds(1);

const toFileError = (path: string) => (error: PlatformError.PlatformError) =>
  new FileError({
    reason: error.reason._tag === "NotFound" ? "NotFound" : "Other",
    path,
    message: error.message,
  });

const asFileError = (path: string) => (error: PlatformError.PlatformError | FileError) =>
  error instanceof FileError ? error : toFileError(path)(error);

const toExecError = (error: PlatformError.PlatformError) =>
  new ExecError({ message: error.message });

export class NoJail extends Data.TaggedError("NoJail")<{ readonly message: string }> {}

const isMissing = (error: PlatformError.PlatformError | FileError) =>
  !(error instanceof FileError) && error.reason._tag === "NotFound";

const missing = 44;

const reads = `if [ -d "$1" ]; then echo "It's a folder." >&2; exit 1; fi
[ -e "$1" ] || exit ${missing}
exec cat -- "$1"`;
const receives = 'mkdir -p -- "$(dirname -- "$1")" && exec cat > "$1"';
const starts = 'cd -- "$1" && exec /bin/sh -c "$2"';

export const local = Effect.fn("environment.local")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  yield* fs.makeDirectory(directory, { recursive: true });
  const cwd = yield* fs.realPath(directory);
  const temporary = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath);
  const jail = jailFor(process.platform, cwd, temporary);

  if (jail === undefined) {
    return yield* new NoJail({
      message: "Lumkin runs on Linux and macOS, where it can lock its workspace.",
    });
  }
  const env = {
    PATH: yield* Config.String("PATH"),
    HOME: cwd,
    TMPDIR: process.platform === "linux" ? "/tmp" : temporary,
  };

  const start = (script: string, ...args: ReadonlyArray<string>) =>
    spawner.spawn(
      ChildProcess.make(jail.file, [...jail.args, "/bin/sh", "-c", script, "sh", ...args], {
        cwd,
        env,
        extendEnv: false,
        forceKillAfter: killAfter,
      }),
    );

  const ended = (handle: ChildProcessSpawner.ChildProcessHandle, file: string) =>
    Effect.gen(function* () {
      const said = yield* Effect.forkScoped(Stream.mkString(Stream.decodeText(handle.stderr)));
      const code = Number(yield* handle.exitCode);

      if (code !== 0) {
        return yield* new FileError({
          reason: code === missing ? "NotFound" : "Other",
          path: file,
          message:
            code === missing
              ? `There's no ${file}.`
              : (yield* Fiber.join(said)).trim() || `It ended with ${code}.`,
        });
      }
    }).pipe(Effect.scoped);

  yield* Effect.scoped(Effect.flatMap(start("true"), (handle) => ended(handle, cwd))).pipe(
    Effect.mapError(
      (error) =>
        new NoJail({
          message: [
            "Lumkin couldn't lock its workspace, so it didn't start.",
            isMissing(error) ? jail.install : `${jail.allow} It said: ${error.message}`,
          ].join(" "),
        }),
    ),
  );

  const resolve = (file: string) => path.resolve(cwd, file);

  const readFile = (file: string) =>
    Effect.gen(function* () {
      const handle = yield* start(reads, resolve(file));

      return Stream.concat(
        Stream.mapError(handle.stdout, toFileError(file)),
        Stream.drain(Stream.fromEffect(Effect.mapError(ended(handle, file), asFileError(file)))),
      );
    }).pipe(Effect.mapError(asFileError(file)), Stream.unwrap);

  const act = (file: string, script: string, ...args: ReadonlyArray<string>) =>
    Effect.scoped(Effect.flatMap(start(script, ...args), (handle) => ended(handle, file))).pipe(
      Effect.mapError(asFileError(file)),
    );

  const writeFile = <E>(file: string, contents: Stream.Stream<Uint8Array, E>) =>
    Effect.gen(function* () {
      const target = resolve(file);
      const partial = `${target}.${yield* Random.nextIntBetween(0, 1e9)}.partial`;
      const receive = Effect.gen(function* () {
        const handle = yield* Effect.mapError(start(receives, partial), asFileError(file));

        yield* Stream.run(contents, Sink.mapError(handle.stdin, toFileError(file)));
        yield* Effect.mapError(ended(handle, file), asFileError(file));
      }).pipe(Effect.scoped);

      yield* receive.pipe(
        Effect.andThen(act(file, 'exec mv -f -- "$1" "$2"', partial, target)),
        Effect.onError(() => Effect.ignore(act(file, 'exec rm -f -- "$1"', partial))),
      );
    });

  const exec = (command: string, options: ExecOptions): Stream.Stream<ExecOutput, ExecError> =>
    Effect.gen(function* () {
      const handle = yield* start(starts, resolve(options.cwd ?? "."), command);
      const exited = yield* Deferred.make<number | undefined>();
      const deadline = yield* Effect.forkScoped(Effect.sleep(options.timeout));

      yield* handle.exitCode.pipe(
        Effect.map(Number),
        Effect.orElseSucceed(() => undefined),
        Effect.flatMap((code) => Deferred.succeed(exited, code)),
        Effect.forkScoped,
      );

      const output = Stream.merge(
        Stream.map(handle.stdout, (bytes): ExecOutput => ({ type: "stdout", bytes })),
        Stream.map(handle.stderr, (bytes): ExecOutput => ({ type: "stderr", bytes })),
      ).pipe(
        Stream.interruptWhen(
          Effect.raceFirst(
            Fiber.await(deadline),
            Effect.andThen(Deferred.await(exited), Effect.sleep(drainFor)),
          ),
        ),
      );

      const exit = Effect.raceFirst(
        Effect.map(Deferred.await(exited), (exitCode) => ({ exitCode, timedOut: false })),
        Effect.as(Fiber.await(deadline), { exitCode: undefined, timedOut: true }),
      ).pipe(
        Effect.tap(({ timedOut }) =>
          timedOut ? Effect.ignore(handle.kill({ forceKillAfter: killAfter })) : Effect.void,
        ),
        Effect.map((ended): ExecOutput => ({ type: "exit", ...ended })),
      );

      return Stream.concat(output, Stream.fromEffect(exit));
    }).pipe(Stream.unwrap, Stream.mapError(toExecError));

  return Environment.of({ cwd, readFile, writeFile, exec });
});

export const layerAt = (directory: string) => Layer.effect(Environment, local(directory));
