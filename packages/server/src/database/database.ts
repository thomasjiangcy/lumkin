import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Config, Effect, FileSystem, Layer, Path } from "effect";
import { SqlClient } from "effect/sql";

import { migrations } from "#database/migrations/index.ts";
import { type Migration, migrate } from "./migrator.ts";

export const dataDirectory = Config.NonEmptyString("LUMKIN_DATA_DIR").pipe(
  Config.withDefault(".lumkin"),
);

const configure = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Every write is on disk before the next, even if the power goes, so a tool that can't be run
  // twice is never run without a record that it started.
  yield* sql`pragma synchronous = full`;
  // Otherwise "insert or replace" skips delete triggers.
  yield* sql`pragma recursive_triggers = on`;
});

export const databaseWith = (migrations: ReadonlyArray<Migration>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* dataDirectory;

    yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

    const prepare = Effect.andThen(configure, migrate(migrations, path.join(directory, "backups")));

    return Layer.effectDiscard(prepare).pipe(
      Layer.provideMerge(SqliteClient.layer({ filename: path.join(directory, "lumkin.db") })),
    );
  }).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));

export const Database = databaseWith(migrations);
