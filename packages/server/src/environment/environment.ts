import { Context, Data, type Duration, Effect, Stream } from "effect";

export class FileError extends Data.TaggedError("FileError")<{
  readonly reason: "NotFound" | "TooLarge" | "Other";
  readonly path: string;
  readonly message: string;
}> {}

/** The command could not be run. A command that runs and fails is a result instead. */
export class ExecError extends Data.TaggedError("ExecError")<{
  readonly message: string;
}> {}

export type ExecOptions = {
  readonly timeout: Duration.Duration;
  readonly cwd?: string;
};

/** Output as the command writes it, then exactly one `exit`. */
export type ExecOutput =
  | { readonly type: "stdout"; readonly bytes: Uint8Array }
  | { readonly type: "stderr"; readonly bytes: Uint8Array }
  | {
      readonly type: "exit";
      /** Missing when the command was killed or the environment didn't report one. */
      readonly exitCode: number | undefined;
      readonly timedOut: boolean;
    };

/**
 * Where tools act: a file system and a shell. One of your machines, a sandbox, or a local folder.
 * Relative paths resolve against `cwd`, but nothing stops a path or command from going outside it.
 *
 * Everything streams, so nothing has to fit in memory. Tools mostly use the helpers below, which
 * collect up to a limit.
 */
export class Environment extends Context.Service<
  Environment,
  {
    /** Absolute. */
    readonly cwd: string;
    readonly readFile: (path: string) => Stream.Stream<Uint8Array, FileError>;
    /**
     * Replaces the file only once all of `contents` has arrived, so a failure leaves it as it was.
     * Creates missing parent directories.
     */
    readonly writeFile: <E>(
      path: string,
      contents: Stream.Stream<Uint8Array, E>,
    ) => Effect.Effect<void, FileError | E>;
    /**
     * Runs through the environment's shell. Every environment stops the command at `timeout`.
     * Ending the stream early stops the reading, and stops the command too where the environment can.
     */
    readonly exec: (command: string, options: ExecOptions) => Stream.Stream<ExecOutput, ExecError>;
  }
>()("lumkin/Environment") {}

const concat = (chunks: ReadonlyArray<Uint8Array>) => {
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return bytes;
};

/** The whole file, unless it is larger than `maxBytes`. */
export const readAll = Effect.fn("environment.readAll")(function* (
  path: string,
  options: { readonly maxBytes: number },
) {
  const env = yield* Environment;
  const chunks: Array<Uint8Array> = [];
  let size = 0;

  yield* Stream.runForEach(env.readFile(path), (chunk) => {
    size += chunk.length;
    chunks.push(chunk);

    return size > options.maxBytes
      ? Effect.fail(
          new FileError({
            reason: "TooLarge",
            path,
            message: `${path} is larger than ${options.maxBytes} bytes.`,
          }),
        )
      : Effect.void;
  });

  return concat(chunks);
});

export const writeAll = Effect.fn("environment.writeAll")(function* (
  path: string,
  contents: Uint8Array,
) {
  const env = yield* Environment;

  yield* env.writeFile(path, Stream.make(contents));
});

/** Keeps the last `limit` bytes of what it is given. */
const tail = (limit: number) => {
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  let dropped = false;

  return {
    add: (chunk: Uint8Array) => {
      chunks.push(chunk);
      size += chunk.length;

      while (chunks.length > 1 && size - (chunks[0]?.length ?? 0) >= limit) {
        size -= chunks.shift()?.length ?? 0;
        dropped = true;
      }
    },
    result: () => {
      const bytes = concat(chunks);
      const kept = bytes.subarray(Math.max(0, bytes.length - limit));

      return {
        text: new TextDecoder().decode(kept),
        truncated: dropped || kept.length < bytes.length,
      };
    },
  };
};

export type RunOptions = ExecOptions & {
  /** Per stream, keeping the end. Default 1 MB. */
  readonly maxOutputBytes?: number;
};

export type RunResult = {
  readonly exitCode: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly timedOut: boolean;
};

/** Runs a command to its end, keeping the end of its output. */
export const run = Effect.fn("environment.run")(function* (command: string, options: RunOptions) {
  const env = yield* Environment;
  const limit = options.maxOutputBytes ?? 1_000_000;
  const stdout = tail(limit);
  const stderr = tail(limit);
  let exit: Pick<RunResult, "exitCode" | "timedOut"> = { exitCode: undefined, timedOut: false };

  yield* Stream.runForEach(env.exec(command, options), (output) =>
    Effect.sync(() => {
      switch (output.type) {
        case "stdout":
          return stdout.add(output.bytes);
        case "stderr":
          return stderr.add(output.bytes);
        case "exit":
          exit = output;
      }
    }),
  );

  const out = stdout.result();
  const err = stderr.result();

  return {
    exitCode: exit.exitCode,
    stdout: out.text,
    stderr: err.text,
    truncated: out.truncated || err.truncated,
    timedOut: exit.timedOut,
  } satisfies RunResult;
});
