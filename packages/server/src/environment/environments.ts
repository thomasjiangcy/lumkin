import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Context, Effect, Layer, Option, Path } from "effect";

import { dataDirectory } from "#database/database.ts";
import { kindOf } from "#thread/kind.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";

export class Environments extends Context.Service<
  Environments,
  {
    readonly forThread: (
      threadId: number,
    ) => Effect.Effect<Option.Option<Context.Service.Shape<typeof Environment>>>;
  }
>()("lumkin/Environments") {}

export const workspaceFor = Effect.fn("environments.workspaceFor")(function* (threadId: number) {
  const { forThread } = yield* Environments;

  return (yield* kindOf(threadId)) === "shared" ? Option.none() : yield* forThread(threadId);
});

export const none = Layer.succeed(Environments, {
  forThread: () => Effect.succeedNone,
});

export const localIn = (directory: string) =>
  Layer.effect(
    Environments,
    Effect.map(local(directory), (environment) => ({
      forThread: () => Effect.succeedSome(environment),
    })),
  ).pipe(Layer.provide(NodeServices.layer));

export const EnvironmentsFromConfig = Effect.gen(function* () {
  const choice = yield* Config.Literal("local", "LUMKIN_ENVIRONMENT").pipe(Config.option);

  if (Option.isNone(choice)) {
    return none;
  }

  const path = yield* Path.Path;

  yield* Effect.logWarning(
    "LUMKIN_ENVIRONMENT=local isn't a sandbox: commands can read anything Lumkin can, its secrets and API keys included",
  );

  return localIn(path.join(yield* dataDirectory, "workspace"));
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));
