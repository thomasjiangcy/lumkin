import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Context, Effect, Layer, Option, Path } from "effect";

import { dataDirectory } from "#database/database.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";

/**
 * Where each thread's tools act. For now there is at most one environment, shared by every
 * thread. Later it may be one of your machines or a sandbox, chosen per thread.
 */
export class Environments extends Context.Service<
  Environments,
  {
    readonly forThread: (
      threadId: number,
    ) => Effect.Effect<Option.Option<Context.Service.Shape<typeof Environment>>>;
  }
>()("lumkin/Environments") {}

/** No environment, so threads get no tools that act on files or run commands. */
export const none = Layer.succeed(Environments, {
  forThread: () => Effect.succeedNone,
});

/** A folder on this machine, shared by every thread. Not a sandbox. */
export const localIn = (directory: string) =>
  Layer.effect(
    Environments,
    Effect.map(local(directory), (environment) => ({
      forThread: () => Effect.succeedSome(environment),
    })),
  ).pipe(Layer.provide(NodeServices.layer));

/**
 * `LUMKIN_ENVIRONMENT=local` gives threads `workspace` under the data directory. Unset, they
 * get none, since commands there can reach anything the server's user account can.
 */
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
