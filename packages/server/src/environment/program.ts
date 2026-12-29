import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer } from "effect";
import { RpcSerialization, RpcServer } from "effect/rpc";

import { local } from "./local.ts";
import { answersFor, WorkspaceRpcs } from "./rpcs.ts";

const inputEnds = Effect.callback<void>((resume) => {
  process.stdin.once("end", () => resume(Effect.void));
});

export const answer = Effect.fnUntraced(function* (folder: string) {
  const workspace = yield* local(folder);

  yield* RpcServer.layer(WorkspaceRpcs).pipe(
    Layer.provide(WorkspaceRpcs.toLayer(answersFor(() => Effect.succeed(workspace)))),
    Layer.provide(RpcServer.layerProtocolStdio),
    Layer.provide(RpcSerialization.layerSchemaBinary()),
    Layer.launch,
    Effect.raceFirst(inputEnds),
  );
}, Effect.provide(NodeServices.layer));
