import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Context, Effect, Layer, Option, Path } from "effect";

import { dataDirectory } from "#database/database.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";

/**
 * Where each conversation's tools act. For now there is at most one environment, shared by every
 * conversation. Later it may be one of your machines or a sandbox, chosen per conversation.
 */
export class Environments extends Context.Service<
  Environments,
  {
    readonly forConversation: (
      conversationId: number,
    ) => Effect.Effect<Option.Option<Context.Service.Shape<typeof Environment>>>;
  }
>()("lumkin/Environments") {}

/** No environment, so conversations get no tools that act on files or run commands. */
export const none = Layer.succeed(Environments, {
  forConversation: () => Effect.succeedNone,
});

/** A folder on this machine, shared by every conversation. Not a sandbox. */
export const localIn = (directory: string) =>
  Layer.effect(
    Environments,
    Effect.map(local(directory), (environment) => ({
      forConversation: () => Effect.succeedSome(environment),
    })),
  ).pipe(Layer.provide(NodeServices.layer));

/**
 * `LUMKIN_ENVIRONMENT=local` gives conversations `workspace` under the data directory. Unset, they
 * get none, since commands there can reach anything the server's user account can.
 */
export const EnvironmentsFromConfig = Effect.gen(function* () {
  const choice = yield* Config.Literal("local", "LUMKIN_ENVIRONMENT").pipe(Config.option);

  if (Option.isNone(choice)) {
    return none;
  }

  const path = yield* Path.Path;

  return localIn(path.join(yield* dataDirectory, "workspace"));
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));
