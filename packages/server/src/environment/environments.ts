import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Context, Effect, Layer, Option, Path } from "effect";

import { dataDirectory } from "#database/database.ts";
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

  return localIn(path.join(yield* dataDirectory, "workspace")).pipe(
    Layer.catchTag("NoJail", ({ message }) =>
      Layer.effect(
        Environments,
        Effect.as(
          Effect.logWarning(`${message} Threads get no workspace until it can.`),
          Environments.of({ forThread: () => Effect.succeedNone }),
        ),
      ),
    ),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));
