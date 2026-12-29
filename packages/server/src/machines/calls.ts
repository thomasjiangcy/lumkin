import { Duration, Effect, Layer, Schema } from "effect";
import { NetAddress } from "effect/net";
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";

import { pingEvery } from "./protocol.ts";

export const Ending = Schema.Literals(["replaced", "removed"]);
export type Ending = typeof Ending.Type;

export class MachineRpcs extends RpcGroup.make(Rpc.make("leave", { payload: { why: Ending } })) {}

export const callMachine = Effect.fnUntraced(function* (calls: Socket.Socket) {
  const connection = yield* Layer.build(
    RpcClient.layerProtocolSocket({
      pingInterval: pingEvery,
      pingTimeout: Duration.infinity,
    }).pipe(
      Layer.provide(Layer.succeed(Socket.Socket, calls)),
      Layer.provideMerge(RpcSerialization.layerSchemaBinary()),
    ),
  );

  return yield* RpcClient.make(MachineRpcs).pipe(Effect.provide(connection));
});

const only = (calls: Socket.Socket) =>
  Layer.succeed(SocketServer.SocketServer, {
    address: NetAddress.unixPathAddress(""),
    run: (handler) => Effect.andThen(Effect.orDie(handler(calls)), Effect.never),
  });

export const answerLumkin = (
  calls: Socket.Socket,
  answers: { readonly leave: (why: Ending) => Effect.Effect<unknown> },
) =>
  RpcServer.layer(MachineRpcs).pipe(
    Layer.provide(MachineRpcs.toLayer({ leave: ({ why }) => Effect.asVoid(answers.leave(why)) })),
    Layer.provide(RpcServer.layerProtocolSocketServer),
    Layer.provide(only(calls)),
    Layer.provide(RpcSerialization.layerSchemaBinary()),
    Layer.launch,
  );
