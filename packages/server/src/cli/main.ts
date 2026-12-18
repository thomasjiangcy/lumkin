import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cause, Console, Effect, Exit, Layer, Logger, Runtime } from "effect";
import { Command } from "effect/cli";

import { version } from "#version.ts";

const serve = Command.make("serve", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("./serve.ts")),
    ({ Lumkin }) => Layer.launch(Lumkin),
  ),
).pipe(Command.withDescription("Runs the server until it is stopped."));

const init = Command.make("init", {}, () =>
  Effect.flatMap(
    Effect.promise(() => import("./init.ts")),
    ({ init }) => init,
  ),
).pipe(Command.withDescription("Prints a one-time link to set up Lumkin's owner."));

const printVersion = Command.make("version", {}, () => Console.log(version)).pipe(
  Command.withDescription("Prints which release this is."),
);

const cli = Command.make("lumkin").pipe(Command.withSubcommands([serve, init, printVersion]));

const teardown: Runtime.Teardown = (exit, onExit) =>
  Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
    ? Runtime.defaultTeardown(exit, onExit)
    : onExit(0);

Command.run(cli, { version }).pipe(
  Effect.tapCause((cause) =>
    Cause.hasInterruptsOnly(cause) || !Runtime.getErrorReported(Cause.squash(cause))
      ? Effect.void
      : Effect.logError(cause),
  ),
  Effect.provide(NodeServices.layer),
  Effect.provideService(Logger.LogToStderr, true),
  NodeRuntime.runMain({ teardown, disableErrorReporting: true }),
);
