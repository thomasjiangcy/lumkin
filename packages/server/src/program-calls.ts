import { type ChildProcessByStdio, spawn } from "node:child_process";
import { Duplex, Readable, Writable } from "node:stream";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { Deferred, Duration, Effect, Layer } from "effect";
import { RpcClient, type RpcClientError, RpcSerialization } from "effect/rpc";
import { Socket } from "effect/socket";

import { type Command, runProgram, Stopped } from "#programs.ts";

const longestStopping = Duration.seconds(1);

const pipesOf = ({ stdin, stdout }: ChildProcessByStdio<Writable, Readable, null>) => {
  const pipes = Duplex.from({
    readable: Readable.toWeb(stdout),
    writable: Writable.toWeb(stdin),
  });
  const leaveToStopped = () => {};

  return pipes.on("error", leaveToStopped);
};

export const callProgram = Effect.fnUntraced(function* (
  [file, ...args]: Command,
  env: NodeJS.ProcessEnv,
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

  return { connection, stopped: Deferred.await(stopped) };
});

export const whyLost =
  (gone: Effect.Effect<never, Stopped>) =>
  ({ message }: RpcClientError.RpcClientError) =>
    gone.pipe(
      Effect.timeoutOrElse({
        duration: longestStopping,
        orElse: () => Effect.fail(new Stopped({ message })),
      }),
    );
