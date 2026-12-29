import { type ChildProcessByStdio, spawn } from "node:child_process";
import { Duplex, Readable, Writable } from "node:stream";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { Deferred, Duration, Effect, Layer } from "effect";
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import { type Command, runProgram, Stopped } from "#programs.ts";
import { type Act, BrowserRpcs, type Open, type RunningBrowser } from "./rpcs.ts";

const longestStopping = Duration.seconds(1);

const pipesOf = ({ stdin, stdout }: ChildProcessByStdio<Writable, Readable, null>) => {
  const pipes = Duplex.from({
    readable: Readable.toWeb(stdout),
    writable: Writable.toWeb(stdin),
  });
  const leaveToStopped = () => {};

  return pipes.on("error", leaveToStopped);
};

export const startBrowser = Effect.fn("browser.start")(function* (
  [file, ...args]: Command,
  first: RunningBrowser,
  env: NodeJS.ProcessEnv = {},
) {
  const { child, stopped } = yield* runProgram(() =>
    spawn(file, args, { env, stdio: ["pipe", "pipe", "inherit"] }),
  );
  const connection = yield* Layer.build(
    RpcClient.layerProtocolSocket({ pingInterval: Duration.infinity }).pipe(
      Layer.provide(
        Layer.effect(
          Socket.Socket,
          NodeSocket.fromDuplex(
            Effect.sync(() => pipesOf(child)),
            { disableReconnects: true },
          ),
        ),
      ),
      Layer.provideMerge(RpcSerialization.layerSchemaBinary()),
    ),
  );
  const rpc = yield* RpcClient.make(BrowserRpcs).pipe(Effect.provide(connection));
  const unlessStopped = <A>(answer: Effect.Effect<A, Stopped | RpcClientError.RpcClientError>) =>
    answer.pipe(
      Effect.catchTag("RpcClientError", ({ message }) =>
        Deferred.await(stopped).pipe(
          Effect.timeoutOrElse({
            duration: longestStopping,
            orElse: () => Effect.fail(new Stopped({ message })),
          }),
        ),
      ),
      Effect.raceFirst(Deferred.await(stopped)),
    );

  yield* unlessStopped(rpc.start(first));

  return {
    open: (page: Open) => unlessStopped(rpc.open(page)),
    act: (steps: Act) => unlessStopped(rpc.act(steps)),
  };
});

export type Browser = Effect.Success<ReturnType<typeof startBrowser>>;
