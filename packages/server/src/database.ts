import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Config, Effect, FileSystem, Layer, Path } from "effect";

const dataDirectory = Config.NonEmptyString("LUMKIN_DATA_DIR").pipe(Config.withDefault(".lumkin"));

export const Database = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* dataDirectory;

  yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

  return SqliteClient.layer({ filename: path.join(directory, "lumkin.db") });
}).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
