import { Duration, Effect, Layer, Schema, Stream } from "effect";
import { NetAddress } from "effect/net";
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";

import { LumkinBase, LumkinBaseState } from "#sandbox/lumkin-base.ts";
import { SandboxRefused, Sandboxes } from "#sandbox/sandboxes.ts";
import { pingEvery } from "./protocol.ts";
import { Resources, resources } from "./resources.ts";

export const Ending = Schema.Literals(["replaced", "removed"]);
export type Ending = typeof Ending.Type;

export class MachineRpcs extends RpcGroup.make(
  Rpc.make("leave", { payload: { why: Ending } }),
  Rpc.make("resources", { success: Resources }),
  Rpc.make("setup", { success: LumkinBaseState, stream: true }),
  Rpc.make("sandbox", { success: Schema.String, error: SandboxRefused, stream: true }),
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

export const answerWith = <E, R>(
  calls: Socket.Socket,
  handlers: Layer.Layer<Rpc.ToHandler<RpcGroup.Rpcs<typeof MachineRpcs>>, E, R>,
) =>
  RpcServer.layer(MachineRpcs).pipe(
    Layer.provide(handlers),
    Layer.provide(RpcServer.layerProtocolSocketServer),
    Layer.provide(only(calls)),
    Layer.provide(RpcSerialization.layerSchemaBinary()),
    Layer.launch,
  );

export const answerLumkin = (
  calls: Socket.Socket,
  answers: { readonly leave: (why: Ending) => Effect.Effect<unknown> },
) =>
  answerWith(
    calls,
    MachineRpcs.toLayer(
      Effect.gen(function* () {
        const { states } = yield* LumkinBase;
        const { room, open } = yield* Sandboxes;

        return {
          leave: ({ why }) => Effect.asVoid(answers.leave(why)),
          resources: () => Effect.flatMap(room, resources),
          setup: () => states,
          sandbox: () => Stream.scoped(Stream.concat(Stream.fromEffect(open), Stream.never)),
        };
      }),
    ),
  );
