import { createRequire } from "node:module";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Context, Data, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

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

/** The Claude Code on this machine, which keeps its own sign-in. Lumkin only asks about it. */
export class ClaudeCode extends Context.Service<
  ClaudeCode,
  { readonly status: Effect.Effect<typeof ClaudeStatus.Type, ClaudeCodeUnavailable> }
>()("lumkin/connections/ClaudeCode") {}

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

  return ClaudeCode.of({ status });
});

export const layer = (executable: Effect.Effect<string, ClaudeCodeUnavailable>) =>
  Layer.effect(ClaudeCode, make(executable)).pipe(Layer.provide(NodeServices.layer));

export const ClaudeCodeBundled = layer(bundled);
