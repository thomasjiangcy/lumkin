import { Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { dataDirectory } from "#data-directory.ts";
import { databaseIn } from "#database/open.ts";
import { migrations } from "./migrations/index.ts";

export class Control extends Context.Service<Control, SqlClient.SqlClient>()("lumkin/Control") {
  static readonly layer = Effect.map(dataDirectory, (folder) =>
    Layer.effect(Control, SqlClient.SqlClient).pipe(
      Layer.provide(databaseIn(folder, "control.db", migrations)),
    ),
  ).pipe(Layer.unwrap);
}
