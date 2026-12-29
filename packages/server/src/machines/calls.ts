import { Duration, Effect, Layer, Schema, Stream } from "effect";
import { NetAddress } from "effect/net";
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";

import { Act, Answer, Open } from "#browser/rpcs.ts";
import { answersFor, WorkspaceRpcs } from "#environment/rpcs.ts";
import { Stopped } from "#programs.ts";
import { LumkinBase } from "#sandbox/lumkin-base.ts";
import { SandboxRefused, Sandboxes } from "#sandbox/sandboxes.ts";
import { Setup } from "#sandbox/setup.ts";
import { pingEvery } from "./protocol.ts";
import { Resources, resources } from "./resources.ts";

export const Ending = Schema.Literals(["replaced", "removed"]);
export type Ending = typeof Ending.Type;

export class MachineRpcs extends RpcGroup.make(
  Rpc.make("leave", { payload: { why: Ending } }),
  Rpc.make("resources", { success: Resources }),
  Rpc.make("setup", { success: Setup, stream: true }),
  Rpc.make("sandbox", {
    payload: { snapshot: Schema.String },
    success: Schema.String,
    error: SandboxRefused,
    stream: true,
  }),
  Rpc.make("openPage", {
    payload: { sandbox: Schema.String, page: Open },
    success: Answer,
    error: Stopped,
  }),
  Rpc.make("actOnPage", {
    payload: { sandbox: Schema.String, steps: Act },
    success: Answer,
    error: Stopped,
  }),
).merge(WorkspaceRpcs) {}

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
        const { setups } = yield* LumkinBase;
        const { room, open, browserIn, workspaceIn } = yield* Sandboxes;

        return {
          leave: ({ why }) => Effect.asVoid(answers.leave(why)),
          resources: () => Effect.flatMap(room, resources),
          setup: () => setups,
          openPage: ({ sandbox, page }) =>
            Effect.flatMap(browserIn(sandbox), ({ open }) => open(page)),
          actOnPage: ({ sandbox, steps }) =>
            Effect.flatMap(browserIn(sandbox), ({ act }) => act(steps)),
          sandbox: ({ snapshot }) =>
            Stream.scoped(Stream.concat(Stream.fromEffect(open(snapshot)), Stream.never)),
          ...answersFor(workspaceIn),
        };
      }),
    ),
  );
