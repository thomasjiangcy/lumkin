import { Effect, Layer, Option } from "effect";

import { Workspaces } from "#environment/workspaces.ts";

export const AsIfSandboxed = Layer.effect(
  Workspaces,
  Effect.map(Workspaces, (local) => ({
    ...local,
    serverImage: Option.some({
      comesWith: [],
      tryAdding: () => Effect.die("Nothing is added here."),
      settled: Effect.die("Nothing is built here."),
    }),
  })),
).pipe(Layer.provide(Workspaces.layerLocal));
