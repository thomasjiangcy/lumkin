import { access, constants } from "node:fs/promises";
import { join, resolve } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type Cause,
  Config,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Queue,
  Ref,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { IPty } from "node-pty";

import { ClaudeStatus } from "@lumkin/api/connections/claude-plan.ts";
import { Member } from "#member/member.ts";
import type { Download } from "./download.ts";
import { ClaudeCodeUnavailable, ClaudeExecutable, unavailable } from "./executable.ts";

const checkFor = Duration.seconds(10);
const stopFor = Duration.seconds(2);

const AuthStatus = Schema.fromJsonString(
  Schema.Struct({
    loggedIn: Schema.Boolean,
    authMethod: Schema.String,
    subscriptionType: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);

export interface SignInTerminal {
  readonly output: Stream.Stream<string>;
  readonly write: (data: string) => Effect.Effect<void>;
  readonly resize: (columns: number, rows: number) => Effect.Effect<void>;
}

export const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const { id, folder } = yield* Member;
  const { path, download, terminals } = yield* ClaudeExecutable;
  const executable = path(id);
  const directory = resolve(folder, "claude-code");
  const config = join(directory, "config");
  const env: Record<string, string> = { CLAUDE_CONFIG_DIR: config };
  for (const name of ["HOME", "PATH", "USER"]) {
    const value = yield* Config.option(Config.String(name));
    if (Option.isSome(value)) env[name] = value.value;
  }
  yield* fs.makeDirectory(config, { recursive: true, mode: 0o700 });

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
    download === undefined ? signedIn : Effect.flatMap(download.start(id), statusOf);
  const cancelDownload = download === undefined ? Effect.void : download.cancel(id);

  const signIn = Effect.fn("claudeCode.signIn")(function* (size: {
    readonly columns: number;
    readonly rows: number;
  }) {
    const file = yield* executable;
    yield* Effect.tryPromise({
      try: () => access(file, constants.X_OK),
      catch: () => unavailable("Claude Code isn't on this machine"),
    });
    const pty = yield* terminals;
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
          cwd: directory,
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

  return ClaudeCode.of({
    executable,
    directory,
    env,
    status,
    startDownload,
    cancelDownload,
    signIn,
  });
});

export class ClaudeCode extends Context.Service<
  ClaudeCode,
  {
    readonly executable: Effect.Effect<string, ClaudeCodeUnavailable>;
    readonly directory: string;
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
  static readonly layer = Layer.effect(ClaudeCode, make).pipe(Layer.provide(NodeServices.layer));
}
