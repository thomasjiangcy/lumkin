import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cause, Effect, Exit, Runtime } from "effect";
import { Command } from "effect/cli";

import { cli } from "./cli.ts";
import { version } from "./version.ts";

// Being stopped is how a server ends, so it exits with 0, not the 130 kept for interruptions.
const teardown: Runtime.Teardown = (exit, onExit) =>
  Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
    ? Runtime.defaultTeardown(exit, onExit)
    : onExit(0);

Command.run(cli, { version }).pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain({ teardown }),
);
