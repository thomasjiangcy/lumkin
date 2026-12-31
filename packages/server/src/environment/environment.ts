import { Context, type Duration, Effect, Schema, Stream } from "effect";

export class FileError extends Schema.TaggedError<FileError>()("FileError", {
  reason: Schema.Literals(["NotFound", "TooLarge", "NoRoom", "Other"]),
  path: Schema.String,
  message: Schema.String,
}) {}

export class ExecError extends Schema.TaggedError<ExecError>()("ExecError", {
  message: Schema.String,
}) {}

export const Part = Schema.Struct({ offset: Schema.Int, bytesToRead: Schema.Int });
export type Part = typeof Part.Type;

export type ExecOptions = {
  readonly timeout: Duration.Duration;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
};

export const ExecOutput = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["stdout", "stderr"]), bytes: Schema.Uint8Array }),
  Schema.Struct({
    type: Schema.Literal("exit"),
    exitCode: Schema.UndefinedOr(Schema.Int),
    timedOut: Schema.Boolean,
  }),
]);
export type ExecOutput = typeof ExecOutput.Type;

export class Environment extends Context.Service<
  Environment,
  {
    readonly cwd: string;
    readonly readFile: (path: string, part?: Part) => Stream.Stream<Uint8Array, FileError>;
    readonly sizeOf: (path: string) => Effect.Effect<number, FileError>;
    readonly writeFile: <E>(
      path: string,
      contents: Stream.Stream<Uint8Array, E>,
    ) => Effect.Effect<void, FileError | E>;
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
  readonly maxOutputBytes?: number;
};

export type RunResult = {
  readonly exitCode: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly timedOut: boolean;
};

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
