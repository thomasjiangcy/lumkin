import { join } from "node:path";

import { Context, Duration, Effect, Layer, LayerMap, type Scope } from "effect";
import { SqlClient } from "effect/sql";

import { dataDirectory } from "#data-directory.ts";
import { databaseIn } from "#database/open.ts";
import { finishRestoring } from "./copies.ts";
import { migrations } from "./migrations/index.ts";
import { keptNookIds } from "./nooks.ts";

export const nookFolder = (id: string) =>
  Effect.map(dataDirectory, (data) => join(data, "nooks", id));

export const nookData = (id: string) =>
  Effect.map(nookFolder(id), (folder) => join(folder, "data.db"));

export class NookDatabases extends Context.Service<
  NookDatabases,
  {
    readonly open: (id: string) => Effect.Effect<SqlClient.SqlClient, never, Scope.Scope>;
    readonly close: (id: string) => Effect.Effect<void>;
  }
>()("lumkin/NookDatabases") {
  static readonly layer = Layer.effect(
    NookDatabases,
    Effect.gen(function* () {
      const data = yield* dataDirectory;
      const databases = yield* LayerMap.make(
        (id: string) => {
          const folder = join(data, "nooks", id);

          return Layer.effectDiscard(finishRestoring(folder)).pipe(
            Layer.provideMerge(Layer.fresh(databaseIn(folder, "nook.db", migrations))),
          );
        },
        { idleTimeToLive: Duration.infinity },
      );
      const open = (id: string) =>
        Effect.map(databases.contextEffect(id), Context.get(SqlClient.SqlClient));

      yield* Effect.forEach(yield* keptNookIds, (id) => Effect.scoped(open(id)), {
        discard: true,
      });

      return {
        open: (id) => Effect.orDie(open(id)),
        close: (id) => databases.invalidate(id),
      };
    }),
  );
}
