import { Effect } from "effect";
import { RpcClient } from "effect/rpc";

import { callProgram } from "#program-calls.ts";
import type { Command } from "#programs.ts";
import { WorkspaceRpcs, workspaceOver } from "./rpcs.ts";

export const startWorkspace = Effect.fn("environment.start")(function* (
  command: Command,
  cwd: string,
  env: NodeJS.ProcessEnv,
) {
  const { connection, stopped } = yield* callProgram(command, env);
  const calls = yield* RpcClient.make(WorkspaceRpcs).pipe(Effect.provide(connection));

  return workspaceOver(calls, stopped, { workspace: "", cwd });
});
