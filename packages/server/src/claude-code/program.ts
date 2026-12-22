import { access, constants, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import * as sea from "node:sea";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type Cause,
  Config,
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Queue,
  Ref,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as NodePty from "node-pty";
import type { IPty } from "node-pty";

import { ClaudeStatus } from "@lumkin/api/connections/claude-plan.ts";
import { dataDirectory } from "#database/database.ts";
import { version } from "#version.ts";
import { type Download, type Downloader, downloader, type Release, release } from "./download.ts";

const checkFor = Duration.seconds(10);
const stopFor = Duration.seconds(2);

const AuthStatus = Schema.fromJsonString(
  Schema.Struct({
    loggedIn: Schema.Boolean,
    authMethod: Schema.String,
    subscriptionType: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);

export class ClaudeCodeUnavailable extends Data.TaggedError("ClaudeCodeUnavailable")<{
  readonly message: string;
}> {}

export interface SignInTerminal {
  readonly output: Stream.Stream<string>;
  readonly write: (data: string) => Effect.Effect<void>;
  readonly resize: (columns: number, rows: number) => Effect.Effect<void>;
}

const unavailable = (message: string) => new ClaudeCodeUnavailable({ message });

const bundled = Effect.try({
  try: () =>
    createRequire(import.meta.resolve("@anthropic-ai/claude-agent-sdk")).resolve(
      `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
    ),
  catch: () => new ClaudeCodeUnavailable({ message: "Claude Code isn't on this machine" }),
});

const runtime = Effect.map(dataDirectory, (data) => join(resolve(data), "runtime"));

const loadPty = (directory: string): Promise<typeof NodePty> => {
  if (!sea.isSea()) {
    return import("node-pty");
  }
  const folder = join(directory, "node-pty", version);
  const unpacked = join(folder, "unpacked");

  return access(unpacked)
    .catch(async () => {
      for (const key of sea.getAssetKeys().filter((asset) => asset.startsWith("node-pty/"))) {
        const file = join(folder, key.slice("node-pty/".length));
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, new Uint8Array(sea.getRawAsset(key)), { mode: 0o755 });
      }
      await writeFile(unpacked, "");
    })
    .then(() => createRequire(join(folder, "package.json"))("./lib/index.js"));
};

export const make = Effect.fn("claudeCode.make")(function* (
  executable: Effect.Effect<string, ClaudeCodeUnavailable>,
  download?: Downloader,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const unpackTo = yield* runtime;
  const env: Record<string, string> = {};
  for (const name of ["HOME", "PATH", "USER", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"]) {
    const value = yield* Config.option(Config.String(name));
    if (Option.isSome(value)) env[name] = value.value;
  }

  type Running = { readonly terminal: IPty; readonly exited: Deferred.Deferred<void> };
  const running = yield* Ref.make(Option.none<Running>());
  const signal = (terminal: IPty, name: "SIGHUP" | "SIGKILL") =>
    Effect.sync(() => {
      try {
        terminal.kill(name);
      } catch {}
    });
  const stop = ({ terminal, exited }: Running) =>
    Effect.andThen(
      signal(terminal, "SIGHUP"),
      Deferred.await(exited).pipe(
        Effect.timeoutOrElse({
          duration: stopFor,
          orElse: () => Effect.andThen(signal(terminal, "SIGKILL"), Deferred.await(exited)),
        }),
      ),
    );

  const signedIn = Effect.gen(function* () {
    const handle = yield* spawner.spawn(
      ChildProcess.make(yield* executable, ["auth", "status"], { env, extendEnv: false }),
    );
    const printed = yield* handle.stdout.pipe(Stream.decodeText, Stream.mkString);
    const auth = yield* Schema.decodeEffect(AuthStatus)(printed);
    const signedIn =
      auth.loggedIn && (auth.authMethod === "claude.ai" || auth.authMethod === "oauth_token");
    const plan = auth.subscriptionType ?? null;

    return ClaudeStatus.cases.Ready.make({
      signedIn,
      plan: signedIn && plan !== null ? `Claude ${plan[0]?.toUpperCase()}${plan.slice(1)}` : null,
    });
  }).pipe(
    Effect.scoped,
    Effect.timeout(checkFor),
    Effect.catchTags({
      SchemaError: (error) => Effect.fail(new ClaudeCodeUnavailable({ message: error.message })),
      PlatformError: (error) => Effect.fail(new ClaudeCodeUnavailable({ message: error.message })),
      TimeoutError: () =>
        Effect.fail(new ClaudeCodeUnavailable({ message: "Claude Code didn't answer in time" })),
    }),
    Effect.withSpan("claudeCode.status"),
  );

  const statusOf = (
    state: Download,
  ): Effect.Effect<typeof ClaudeStatus.Type, ClaudeCodeUnavailable> =>
    state._tag === "Ready"
      ? signedIn
      : Effect.succeed(
          state._tag === "Absent"
            ? ClaudeStatus.cases.Absent.make({})
            : state._tag === "Downloading"
              ? ClaudeStatus.cases.Downloading.make({
                  received: state.received,
                  total: state.total,
                })
              : ClaudeStatus.cases.DownloadFailed.make({}),
        );

  const status = download === undefined ? signedIn : Effect.flatMap(download.state, statusOf);
  const startDownload =
    download === undefined ? signedIn : Effect.flatMap(download.start, statusOf);
  const cancelDownload = download === undefined ? Effect.void : download.cancel;

  const signIn = Effect.fn("claudeCode.signIn")(function* (size: {
    readonly columns: number;
    readonly rows: number;
  }) {
    const file = yield* executable;
    yield* Effect.tryPromise({
      try: () => access(file, constants.X_OK),
      catch: () => unavailable("Claude Code isn't on this machine"),
    });
    const pty = yield* Effect.tryPromise({
      try: () => loadPty(unpackTo),
      catch: () => unavailable("Lumkin can't open a terminal on this machine"),
    });
    yield* Effect.flatMap(
      Ref.get(running),
      Option.match({ onNone: () => Effect.void, onSome: stop }),
    );
    const terminal = yield* Effect.try({
      try: () =>
        pty.spawn(file, ["auth", "login", "--claudeai"], {
          name: "xterm-256color",
          cols: size.columns,
          rows: size.rows,
          cwd: env["HOME"] ?? process.cwd(),
          env: { ...env, TERM: "xterm-256color", BROWSER: "true" },
        }),
      catch: (error) => unavailable(String(error)),
    });
    const printed = yield* Queue.unbounded<string, Cause.Done>();
    const exited = yield* Deferred.make<void>();
    terminal.onData((data) => Queue.offerUnsafe(printed, data));
    terminal.onExit(() => {
      Queue.endUnsafe(printed);
      Deferred.doneUnsafe(exited, Exit.void);
    });

    const current = { terminal, exited };
    yield* Ref.set(running, Option.some(current));
    yield* Effect.addFinalizer(() =>
      Effect.andThen(
        stop(current),
        Ref.update(running, (last) =>
          Option.isSome(last) && last.value === current ? Option.none() : last,
        ),
      ),
    );
    const output = Stream.fromQueue(printed);

    return {
      output,
      write: (data: string) => Effect.sync(() => terminal.write(data)),
      resize: (columns: number, rows: number) => Effect.sync(() => terminal.resize(columns, rows)),
    } satisfies SignInTerminal;
  });

  return ClaudeCode.of({ executable, env, status, startDownload, cancelDownload, signIn });
});

export class ClaudeCode extends Context.Service<
  ClaudeCode,
  {
    readonly executable: Effect.Effect<string, ClaudeCodeUnavailable>;
    readonly env: Readonly<Record<string, string>>;
    readonly status: Effect.Effect<typeof ClaudeStatus.Type, ClaudeCodeUnavailable>;
    readonly startDownload: Effect.Effect<typeof ClaudeStatus.Type, ClaudeCodeUnavailable>;
    readonly cancelDownload: Effect.Effect<void>;
    readonly signIn: (size: {
      readonly columns: number;
      readonly rows: number;
    }) => Effect.Effect<SignInTerminal, ClaudeCodeUnavailable, Scope.Scope>;
  }
>()("lumkin/connections/ClaudeCode") {
  static readonly layerFrom = (executable: Effect.Effect<string, ClaudeCodeUnavailable>) =>
    Layer.effect(ClaudeCode, make(executable)).pipe(Layer.provide(NodeServices.layer));

  static readonly layer = ClaudeCode.layerFrom(bundled);

  static readonly layerDownloaded = (release: Release, from?: string) =>
    Layer.effect(
      ClaudeCode,
      Effect.gen(function* () {
        const download = yield* downloader(release, join(yield* runtime, "claude-code"), from);
        const executable = Effect.flatMap(download.finished, (state) =>
          state._tag === "Ready"
            ? Effect.succeed(state.path)
            : Effect.fail(unavailable("Claude Code couldn't be downloaded")),
        );
        return yield* make(executable, download);
      }),
    ).pipe(Layer.provide(NodeServices.layer));

  static readonly layerHere =
    sea.isSea() && release !== undefined ? ClaudeCode.layerDownloaded(release) : ClaudeCode.layer;
}
