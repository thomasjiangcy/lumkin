import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Effect, FileSystem, Layer, Path } from "effect";
import { SqlClient } from "effect/sql";

import { type Migration, migrate } from "./migrator.ts";

const configure = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`pragma synchronous = full`;
  yield* sql`pragma recursive_triggers = on`;
});

export const databaseIn = <R = never>(
  folder: string,
  name: string,
  migrations: ReadonlyArray<Migration<R>>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });

    const prepare = Effect.andThen(configure, migrate(migrations, path.join(folder, "backups")));

    return Layer.effectDiscard(prepare).pipe(
      Layer.provideMerge(SqliteClient.layer({ filename: path.join(folder, name) })),
    );
  }).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
