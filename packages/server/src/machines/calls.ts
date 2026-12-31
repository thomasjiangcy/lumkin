import { Duration, Effect, Layer, Schema, type Scope, Stream } from "effect";
import { NetAddress } from "effect/net";
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { Socket, SocketServer } from "effect/socket";

import { Act, Answer, HandedBack, Open, Shown, TakeOver, Tell, Watch } from "#browser/rpcs.ts";
import { answersFor, WorkspaceRpcs } from "#environment/rpcs.ts";
import { Stopped } from "#programs.ts";
import { LumkinBase } from "#sandbox/lumkin-base.ts";
import { Asked } from "#sandbox/keeping.ts";
import { SandboxRefused, Sandboxes } from "#sandbox/sandboxes.ts";
import { Setup } from "#sandbox/setup.ts";
import { pingEvery } from "./protocol.ts";
import { Resources, resources } from "./resources.ts";

export const Ending = Schema.Literals(["replaced", "removed"]);
export type Ending = typeof Ending.Type;

const asked = { id: Schema.String, snapshot: Schema.String };

export class MachineRpcs extends RpcGroup.make(
  Rpc.make("leave", { payload: { why: Ending } }),
  Rpc.make("resources", { success: Resources }),
  Rpc.make("setup", { success: Setup, stream: true }),
  Rpc.make("sandbox", {
    payload: { ...asked, kept: Schema.Boolean },
    success: Schema.Void,
    error: SandboxRefused,
    stream: true,
  }),
  Rpc.make("holdSandbox", {
    payload: asked,
    success: Schema.Void,
    error: Stopped,
    stream: true,
  }),
  Rpc.make("removeSandbox", { payload: asked }),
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
  Rpc.make("watchBrowser", {
    payload: { sandbox: Schema.String, ...Watch.fields },
    success: Shown,
    error: Stopped,
    stream: true,
  }),
  Rpc.make("tellBrowser", {
    payload: { sandbox: Schema.String, ...Tell.fields },
    error: Stopped,
  }),
  Rpc.make("takeOverBrowser", {
    payload: { sandbox: Schema.String, ...TakeOver.fields },
    error: Stopped,
  }),
  Rpc.make("handBackBrowser", {
    payload: { sandbox: Schema.String },
    success: Schema.NullOr(HandedBack),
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

const untilLetGo = <E>(opened: Effect.Effect<void, E, Scope.Scope>) =>
  Stream.scoped(Stream.concat(Stream.fromEffect(opened), Stream.never));

export const sandboxAnswers = ({
  open,
  keep,
  hold,
  remove,
}: Pick<typeof Sandboxes.Service, "open" | "keep" | "hold" | "remove">) => ({
  sandbox: ({ id, snapshot, kept }: { id: string; snapshot: string; kept: boolean }) =>
    untilLetGo((kept ? keep : open)(new Asked({ id, snapshot }))),
  holdSandbox: (asked: { id: string; snapshot: string }) => untilLetGo(hold(new Asked(asked))),
  removeSandbox: (asked: { id: string; snapshot: string }) => remove(new Asked(asked)),
});

export const heldBy = <E>(answers: Stream.Stream<void, E>) =>
  Effect.flatMap(Stream.toPull(answers), (pull) =>
    Effect.as(pull, { ended: Effect.asVoid(Effect.exit(pull)) }),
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
        const sandboxes = yield* Sandboxes;
        const { room, browserIn, workspaceIn } = sandboxes;

        return {
          leave: ({ why }) => Effect.asVoid(answers.leave(why)),
          resources: () => Effect.flatMap(room, resources),
          setup: () => setups,
          openPage: ({ sandbox, page }) =>
            Effect.flatMap(browserIn(sandbox), ({ open }) => open(page)),
          actOnPage: ({ sandbox, steps }) =>
            Effect.flatMap(browserIn(sandbox), ({ act }) => act(steps)),
          watchBrowser: ({ sandbox, watcher }) =>
            Stream.unwrap(Effect.map(browserIn(sandbox), ({ watch }) => watch(watcher))),
          tellBrowser: ({ sandbox, watcher, messages }) =>
            Effect.flatMap(browserIn(sandbox), ({ tell }) => tell(watcher, messages)),
          takeOverBrowser: ({ sandbox, size }) =>
            Effect.flatMap(browserIn(sandbox), ({ takeOver }) => takeOver(size)),
          handBackBrowser: ({ sandbox }) =>
            Effect.flatMap(browserIn(sandbox), ({ handBack }) => handBack()),
          ...sandboxAnswers(sandboxes),
          ...answersFor(workspaceIn),
        };
      }),
    ),
  );
