import { Effect, Stream } from "effect";
import { RpcClient, type RpcClientError } from "effect/rpc";

import { callProgram, whyLost } from "#program-calls.ts";
import type { Command, Stopped } from "#programs.ts";
import type { FromWatcher } from "@lumkin/api/live.ts";
import { type Act, BrowserRpcs, type Open, type RunningBrowser } from "./rpcs.ts";

export const startBrowser = Effect.fn("browser.start")(function* (
  command: Command,
  first: RunningBrowser,
  env: NodeJS.ProcessEnv = {},
) {
  const { connection, stopped } = yield* callProgram(command, env);
  const rpc = yield* RpcClient.make(BrowserRpcs).pipe(Effect.provide(connection));
  const unlessStopped = <A>(answer: Effect.Effect<A, Stopped | RpcClientError.RpcClientError>) =>
    answer.pipe(Effect.catchTag("RpcClientError", whyLost(stopped)), Effect.raceFirst(stopped));

  yield* unlessStopped(rpc.start(first));

  return {
    open: (page: Open) => unlessStopped(rpc.open(page)),
    act: (steps: Act) => unlessStopped(rpc.act(steps)),
    watch: (watcher: string) =>
      rpc
        .watch({ watcher })
        .pipe(
          Stream.catchTag("RpcClientError", (error) => Stream.fromEffect(whyLost(stopped)(error))),
        ),
    tell: (watcher: string, message: FromWatcher) => unlessStopped(rpc.tell({ watcher, message })),
  };
});

export type Browser = Effect.Success<ReturnType<typeof startBrowser>>;
