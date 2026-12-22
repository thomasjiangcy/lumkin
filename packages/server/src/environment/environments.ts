import * as NodeServices from "@effect/platform-node/NodeServices";
import { Context, Effect, Layer, Path } from "effect";

import { MemberFolder } from "#control/member-folder.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";

export class Environments extends Context.Service<
  Environments,
  {
    readonly forThread: (
      threadId: string,
    ) => Effect.Effect<Context.Service.Shape<typeof Environment>>;
  }
>()("lumkin/Environments") {}

export const localIn = (directory: string) =>
  Layer.effect(
    Environments,
    Effect.map(local(directory), (environment) => ({
      forThread: () => Effect.succeed(environment),
    })),
  ).pipe(Layer.provide(NodeServices.layer));

export const localInData = Effect.gen(function* () {
  const path = yield* Path.Path;

  return localIn(path.join(yield* MemberFolder, "workspace"));
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));
