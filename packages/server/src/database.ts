import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Config, Effect, FileSystem, Layer, Path } from "effect";
import { SqlClient } from "effect/sql";

const dataDirectory = Config.NonEmptyString("LUMKIN_DATA_DIR").pipe(Config.withDefault(".lumkin"));

const configure = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // A crash loses nothing. Losing power can lose the latest writes, but does not corrupt the file.
  yield* sql`pragma synchronous = normal`;
  // Otherwise "insert or replace" skips delete triggers.
  yield* sql`pragma recursive_triggers = on`;
});

export const Database = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* dataDirectory;

  yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

  return Layer.effectDiscard(configure).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename: path.join(directory, "lumkin.db") })),
  );
}).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
