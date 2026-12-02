import { access, constants } from "node:fs/promises";
import { createRequire } from "node:module";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type Cause,
  Config,
  Context,
  Data,
  Duration,
  Effect,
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

import type { ClaudeStatus } from "@lumkin/api";

const checkFor = Duration.seconds(10);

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

/**
 * Claude Code's own sign-in, in a terminal. What it shows goes to the owner's page as it is, and
 * what they type comes back the same way. Lumkin reads neither.
 */
export interface SignInTerminal {
  readonly output: Stream.Stream<string>;
  readonly write: (data: string) => Effect.Effect<void>;
  readonly resize: (columns: number, rows: number) => Effect.Effect<void>;
}

/** The Claude Code on this machine, which keeps its own sign-in. */
export class ClaudeCode extends Context.Service<
  ClaudeCode,
  {
    readonly executable: Effect.Effect<string, ClaudeCodeUnavailable>;
    /** All Claude Code is given of Lumkin's environment. */
    readonly env: Readonly<Record<string, string>>;
    readonly status: Effect.Effect<typeof ClaudeStatus.Type, ClaudeCodeUnavailable>;
    /** Runs `claude auth login` until the scope closes, in place of one already running. */
    readonly signIn: (size: {
      readonly columns: number;
      readonly rows: number;
    }) => Effect.Effect<SignInTerminal, ClaudeCodeUnavailable, Scope.Scope>;
  }
>()("lumkin/connections/ClaudeCode") {}

const unavailable = (message: string) => new ClaudeCodeUnavailable({ message });

/** The copy the Agent SDK installs for this platform. Only there when run from source. */
const bundled = Effect.try({
  try: () =>
    createRequire(import.meta.resolve("@anthropic-ai/claude-agent-sdk")).resolve(
      `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
    ),
  catch: () => new ClaudeCodeUnavailable({ message: "Claude Code isn't on this machine" }),
});

export const make = Effect.fn("claudeCode.make")(function* (
  executable: Effect.Effect<string, ClaudeCodeUnavailable>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // Nothing else, so an API key in Lumkin's environment can't take the plan's place. A Mac finds
  // the sign-in by USER.
  const env: Record<string, string> = {};
  for (const name of ["HOME", "PATH", "USER", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"]) {
    const value = yield* Config.option(Config.String(name));
    if (Option.isSome(value)) env[name] = value.value;
  }

  // One sign-in at a time: a new one stops the last.
  const running = yield* Ref.make(Option.none<IPty>());
  const stop = (terminal: IPty) =>
    Effect.sync(() => {
      try {
        terminal.kill();
      } catch {
        // It had exited already.
      }
    });

  const status = Effect.gen(function* () {
    const handle = yield* spawner.spawn(
      ChildProcess.make(yield* executable, ["auth", "status"], { env, extendEnv: false }),
    );
    // It exits 1 when signed out, so what it prints decides.
    const printed = yield* handle.stdout.pipe(Stream.decodeText, Stream.mkString);
    const auth = yield* Schema.decodeEffect(AuthStatus)(printed);
    const signedIn =
      auth.loggedIn && (auth.authMethod === "claude.ai" || auth.authMethod === "oauth_token");
    const plan = auth.subscriptionType ?? null;

    return {
      signedIn,
      plan: signedIn && plan !== null ? `Claude ${plan[0]?.toUpperCase()}${plan.slice(1)}` : null,
    };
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

  const signIn = Effect.fn("claudeCode.signIn")(function* (size: {
    readonly columns: number;
    readonly rows: number;
  }) {
    const file = yield* executable;
    // A terminal starts even for a program that isn't there, and only then ends.
    yield* Effect.tryPromise({
      try: () => access(file, constants.X_OK),
      catch: () => unavailable("Claude Code isn't on this machine"),
    });
    // Loaded only now, since a native module can't be bundled into Lumkin's single executable.
    const pty = yield* Effect.tryPromise({
      try: () => import("node-pty"),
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
          // Not a browser on the server's own screen: the owner opens the link wherever they are.
          env: { ...env, TERM: "xterm-256color", BROWSER: "true" },
        }),
      catch: (error) => unavailable(String(error)),
    });
    yield* Ref.set(running, Option.some(terminal));
    yield* Effect.addFinalizer(() =>
      Effect.andThen(
        stop(terminal),
        Ref.update(running, (current) =>
          Option.isSome(current) && current.value === terminal ? Option.none() : current,
        ),
      ),
    );

    // Listened to from the start, so nothing it prints before the page reads is lost.
    const printed = yield* Queue.unbounded<string, Cause.Done>();
    terminal.onData((data) => Queue.offerUnsafe(printed, data));
    terminal.onExit(() => Queue.endUnsafe(printed));
    const output = Stream.fromQueue(printed);

    return {
      output,
      write: (data: string) => Effect.sync(() => terminal.write(data)),
      resize: (columns: number, rows: number) => Effect.sync(() => terminal.resize(columns, rows)),
    } satisfies SignInTerminal;
  });

  return ClaudeCode.of({ executable, env, status, signIn });
});

export const layer = (executable: Effect.Effect<string, ClaudeCodeUnavailable>) =>
  Layer.effect(ClaudeCode, make(executable)).pipe(Layer.provide(NodeServices.layer));

export const ClaudeCodeBundled = layer(bundled);
