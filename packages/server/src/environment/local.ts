import {
  Config,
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

// Long enough to exit cleanly, short enough not to hold up the turn.
const killAfter = Duration.seconds(2);
// Output still on its way once the command has exited, unless something it started holds it open.
const drainFor = Duration.seconds(1);

const toFileError = (path: string) => (error: PlatformError.PlatformError) =>
  new FileError({
    reason: error.reason._tag === "NotFound" ? "NotFound" : "Other",
    path,
    message: error.message,
  });

const toExecError = (error: PlatformError.PlatformError) =>
  new ExecError({ message: error.message });

/**
 * A folder on this machine. Not a sandbox: commands can reach anything the server's user account
 * can. They don't see the server's environment variables, so its API keys stay out of their output.
 */
export const local = Effect.fn("environment.local")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const cwd = path.resolve(directory);
  const env = { PATH: yield* Config.String("PATH"), HOME: yield* Config.String("HOME") };

  yield* fs.makeDirectory(cwd, { recursive: true });

  const resolve = (file: string) => path.resolve(cwd, file);

  const readFile = (file: string) =>
    fs.stream(resolve(file)).pipe(Stream.mapError(toFileError(file)));

  const writeFile = <E>(file: string, contents: Stream.Stream<Uint8Array, E>) =>
    Effect.gen(function* () {
      const target = resolve(file);
      // Next to the file, so that the rename stays on one file system.
      const partial = `${target}.${yield* Random.nextIntBetween(0, 1e9)}.partial`;
      const toError = toFileError(file);

      yield* fs
        .makeDirectory(path.dirname(target), { recursive: true })
        .pipe(Effect.mapError(toError));
      yield* Stream.run(contents, fs.sink(partial).pipe(Sink.mapError(toError))).pipe(
        Effect.andThen(fs.rename(partial, target).pipe(Effect.mapError(toError))),
        Effect.onError(() => Effect.ignore(fs.remove(partial, { force: true }))),
      );
    });

  const exec = (command: string, options: ExecOptions): Stream.Stream<ExecOutput, ExecError> =>
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make("/bin/sh", ["-c", command], {
          cwd: resolve(options.cwd ?? "."),
          env,
          extendEnv: false,
          forceKillAfter: killAfter,
        }),
      );
      const exited = yield* Deferred.make<number | undefined>();
      const deadline = yield* Effect.forkScoped(Effect.sleep(options.timeout));

      yield* handle.exitCode.pipe(
        Effect.map(Number),
        // Fails only when a signal ended the command, which leaves no exit code.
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

      // Which came first is settled before killing, since killing makes the command exit too.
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
