import { Duration, Effect, Layer, Schema } from "effect";
import { NetAddress } from "effect/net";
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";

import { LumkinBase, LumkinBaseState } from "#sandbox/lumkin-base.ts";
import { pingEvery } from "./protocol.ts";
import { Resources, resources } from "./resources.ts";

export const Ending = Schema.Literals(["replaced", "removed"]);
export type Ending = typeof Ending.Type;

export class MachineRpcs extends RpcGroup.make(
  Rpc.make("leave", { payload: { why: Ending } }),
  Rpc.make("resources", { success: Resources }),
  Rpc.make("prepareLumkinBase", { success: LumkinBaseState }),
) {}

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

export type MachineCalls = Effect.Success<ReturnType<typeof callMachine>>;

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
    Layer.provide(
      MachineRpcs.toLayer(
        Effect.map(LumkinBase, ({ state, prepare }) => ({
          leave: ({ why }) => Effect.asVoid(answers.leave(why)),
          resources: () => Effect.flatMap(state, resources),
          prepareLumkinBase: () => prepare,
        })),
      ),
    ),
    Layer.provide(RpcServer.layerProtocolSocketServer),
    Layer.provide(only(calls)),
    Layer.provide(RpcSerialization.layerSchemaBinary()),
    Layer.launch,
  );
