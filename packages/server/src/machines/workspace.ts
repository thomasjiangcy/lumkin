import { Deferred, Effect } from "effect";

import { workspaceOver } from "#environment/rpcs.ts";
import { Stopped } from "#programs.ts";
import { workspaceFolder } from "#sandbox/workspace-inside.ts";
import type { openSandbox } from "./choosing.ts";

export const workspaceOn = Effect.fn("machines.workspaceOn")(function* ({
  calls,
  sandbox,
  machine,
  ended,
}: Effect.Success<ReturnType<typeof openSandbox>>) {
  const gone = yield* Deferred.make<never, Stopped>();

  yield* ended.pipe(
    Effect.andThen(Deferred.fail(gone, new Stopped({ message: `${machine.name} went away.` }))),
    Effect.forkScoped,
  );

  return workspaceOver(calls, Deferred.await(gone), { workspace: sandbox, cwd: workspaceFolder });
});
