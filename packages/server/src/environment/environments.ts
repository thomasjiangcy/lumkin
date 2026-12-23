import * as NodeServices from "@effect/platform-node/NodeServices";
import { Cache, Context, Duration, Effect, Exit, Layer, Option, Path } from "effect";
import type { SqlClient } from "effect/sql";

import { Member } from "#member/member.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import type { Environment } from "./environment.ts";
import { local } from "./local.ts";

export class Environments extends Context.Service<
  Environments,
  {
    readonly forThread: (
      threadId: string,
    ) => Effect.Effect<
      Context.Service.Shape<typeof Environment>,
      Effect.Error<ReturnType<typeof groupWorkspaceOf>>,
      SqlClient.SqlClient
    >;
  }
>()("lumkin/Environments") {}

export const localIn = (folder: string) =>
  Layer.effect(
    Environments,
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const own = yield* local(path.join(folder, "workspace"));
      const groups = yield* Cache.makeWith((id: string) => local(path.join(folder, "groups", id)), {
        capacity: Infinity,
        timeToLive: (made) => (Exit.isSuccess(made) ? Duration.infinity : Duration.zero),
      });

      return {
        forThread: (threadId) =>
          Effect.flatMap(
            groupWorkspaceOf(threadId),
            Option.match({
              onNone: () => Effect.succeed(own),
              onSome: (id) => Effect.orDie(Cache.get(groups, id)),
            }),
          ),
      };
    }),
  ).pipe(Layer.provide(NodeServices.layer));

export const localInData = Layer.unwrap(Effect.map(Member, ({ folder }) => localIn(folder)));
