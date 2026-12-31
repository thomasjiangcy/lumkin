import { randomUUID } from "node:crypto";

import { Cause, Effect, Fiber, Queue, Schema, Stream } from "effect";
import { Rpc, type RpcClient, RpcClientError, RpcGroup } from "effect/rpc";

import { whyLost } from "#program-calls.ts";
import type { Stopped } from "#programs.ts";
import {
  Environment,
  ExecError,
  type ExecOptions,
  ExecOutput,
  FileError,
  Part,
} from "./environment.ts";

const file = { workspace: Schema.String, path: Schema.String };
const writing = { writing: Schema.String };

export class WorkspaceRpcs extends RpcGroup.make(
  Rpc.make("readFile", {
    payload: { ...file, part: Schema.optionalKey(Part) },
    success: Schema.Uint8Array,
    error: FileError,
    stream: true,
  }),
  Rpc.make("sizeOf", { payload: file, success: Schema.Int, error: FileError }),
  Rpc.make("startWriting", {
    payload: file,
    success: Schema.String,
    error: FileError,
    stream: true,
  }),
  Rpc.make("writePart", { payload: { ...writing, bytes: Schema.Uint8Array }, error: FileError }),
  Rpc.make("finishWriting", { payload: writing, error: FileError }),
  Rpc.make("exec", {
    payload: {
      workspace: Schema.String,
      command: Schema.String,
      timeout: Schema.Duration,
      cwd: Schema.optionalKey(Schema.String),
      env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    },
    success: ExecOutput,
    error: ExecError,
    stream: true,
  }),
) {}

type Shape = typeof Environment.Service;

type Writing = {
  readonly parts: Queue.Queue<Uint8Array, Cause.Done>;
  readonly written: Fiber.Fiber<void, FileError>;
};

const cantReach =
  (path: string) =>
  ({ message }: Stopped) =>
    Effect.fail(new FileError({ reason: "Other", path, message }));
const cantRun = ({ message }: Stopped) => Effect.fail(new ExecError({ message }));

export const reaching = (workspace: Effect.Effect<Shape, Stopped>): Omit<Shape, "cwd"> => {
  const reach = (path: string) => Effect.catchTag(workspace, "Stopped", cantReach(path));

  return {
    readFile: (path, part) =>
      Stream.unwrap(Effect.map(reach(path), ({ readFile }) => readFile(path, part))),
    sizeOf: (path) => Effect.flatMap(reach(path), ({ sizeOf }) => sizeOf(path)),
    writeFile: (path, contents) =>
      Effect.flatMap(reach(path), ({ writeFile }) => writeFile(path, contents)),
    exec: (command, options) =>
      workspace.pipe(
        Effect.catchTag("Stopped", cantRun),
        Effect.map(({ exec }) => exec(command, options)),
        Stream.unwrap,
      ),
  };
};

export const answersFor = (workspaceAt: (id: string) => Effect.Effect<Shape, Stopped>) => {
  const open = new Map<string, Writing>();

  const at = (workspace: string) => reaching(workspaceAt(workspace));

  const start = Effect.fnUntraced(function* (workspace: string, path: string) {
    const { writeFile } = at(workspace);
    const parts = yield* Queue.bounded<Uint8Array, Cause.Done>(1);
    const written = yield* Effect.forkScoped(writeFile(path, Stream.fromQueue(parts)));
    const id = randomUUID();

    yield* Effect.acquireRelease(
      Effect.sync(() => open.set(id, { parts, written })),
      () => Effect.sync(() => open.delete(id)),
    );

    return id;
  });
  const opened = (id: string) =>
    Effect.suspend(() => {
      const found = open.get(id);

      return found === undefined
        ? Effect.fail(
            new FileError({ reason: "Other", path: "", message: "That file isn't being written." }),
          )
        : Effect.succeed(found);
    });

  return {
    readFile: ({ workspace, path, part }: { workspace: string; path: string; part?: Part }) =>
      at(workspace).readFile(path, part),
    sizeOf: ({ workspace, path }: { workspace: string; path: string }) =>
      at(workspace).sizeOf(path),
    startWriting: ({ workspace, path }: { workspace: string; path: string }) =>
      Stream.scoped(Stream.concat(Stream.fromEffect(start(workspace, path)), Stream.never)),
    writePart: ({ writing, bytes }: { writing: string; bytes: Uint8Array }) =>
      Effect.flatMap(opened(writing), ({ parts, written }) =>
        Effect.raceFirst(Effect.asVoid(Queue.offer(parts, bytes)), Fiber.join(written)),
      ),
    finishWriting: ({ writing }: { writing: string }) =>
      Effect.flatMap(opened(writing), ({ parts, written }) =>
        Effect.andThen(Queue.end(parts), Fiber.join(written)),
      ),
    exec: ({
      workspace,
      command,
      ...options
    }: { workspace: string; command: string } & ExecOptions) =>
      at(workspace).exec(command, options),
  };
};

const largestPart = 256 * 1024;

const inParts = (bytes: Uint8Array) =>
  Array.from({ length: Math.ceil(bytes.length / largestPart) }, (_, part) =>
    bytes.subarray(part * largestPart, (part + 1) * largestPart),
  );

export const workspaceOver = (
  calls: RpcClient.FromGroup<typeof WorkspaceRpcs, RpcClientError.RpcClientError>,
  gone: Effect.Effect<never, Stopped>,
  { workspace, cwd }: { readonly workspace: string; readonly cwd: string },
) => {
  const lost = whyLost(gone);
  const closed = () => lost({ message: "The connection to the sandbox closed." });
  const orCantReach =
    (path: string) =>
    <A>(answer: Effect.Effect<A, FileError | RpcClientError.RpcClientError>) =>
      answer.pipe(
        Effect.catchTag("RpcClientError", lost),
        Effect.catchCauseIf(Cause.hasInterruptsOnly, closed),
        Effect.raceFirst(gone),
        Effect.catchTag("Stopped", cantReach(path)),
      );
  const unlessGone = <A, E>(answers: Stream.Stream<A, E | RpcClientError.RpcClientError>) =>
    answers.pipe(
      Stream.catchIf(
        (error) => error instanceof RpcClientError.RpcClientError,
        (error) => Stream.fromEffect(lost(error)),
      ),
      Stream.catchCauseIf(Cause.hasInterruptsOnly, () => Stream.fromEffect(closed())),
      Stream.interruptWhen(gone),
    );

  const writeFile = <E>(path: string, contents: Stream.Stream<Uint8Array, E>) =>
    Effect.gen(function* () {
      const reach = orCantReach(path);
      const [writing] = yield* Effect.flatMap(
        Stream.toPull(calls.startWriting({ workspace, path })),
        (pull) => reach(Effect.catchTag(pull, "Done", () => Effect.never)),
      );

      yield* contents.pipe(
        Stream.flatMap((bytes) => Stream.fromIterable(inParts(bytes))),
        Stream.runForEach((bytes) => reach(calls.writePart({ writing, bytes }))),
        Effect.andThen(reach(calls.finishWriting({ writing }))),
      );
    }).pipe(Effect.scoped);

  return Environment.of({
    cwd,
    readFile: (path, part) =>
      unlessGone(calls.readFile({ workspace, path, ...(part === undefined ? {} : { part }) })).pipe(
        Stream.catchTag("Stopped", (stopped) => Stream.fromEffect(cantReach(path)(stopped))),
      ),
    sizeOf: (path) => orCantReach(path)(calls.sizeOf({ workspace, path })),
    writeFile,
    exec: (command, options) =>
      Stream.merge(
        unlessGone(calls.exec({ workspace, command, ...options })),
        Stream.fromEffect(
          Effect.as(Effect.sleep(options.timeout), {
            type: "exit",
            exitCode: undefined,
            timedOut: true,
          } as const),
        ),
      ).pipe(
        Stream.takeUntil(({ type }) => type === "exit"),
        Stream.catchTag("Stopped", (stopped) => Stream.fromEffect(cantRun(stopped))),
      ),
  });
};
