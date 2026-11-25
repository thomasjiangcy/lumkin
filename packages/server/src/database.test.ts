import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, layer } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { SqlClient } from "effect/sql";

import { Database } from "./database.ts";

const inDirectory = (directory: string) =>
  Database.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );

layer(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))("database", (it) => {
  it.effect("creates the data directory and keeps data after it closes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = path.join(yield* fs.makeTempDirectoryScoped(), "nested", "data");
      const file = path.join(directory, "lumkin.db");

      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`create table note (body text not null)`;
        yield* sql`insert into note ${sql.insert({ body: "kept" })}`;

        // SQLite only has a write-ahead log while the database is open.
        expect(yield* fs.exists(`${file}-wal`)).toBe(true);
      }).pipe(Effect.provide(inDirectory(directory)));

      expect(yield* fs.exists(`${file}-wal`)).toBe(false);

      const notes = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql`select body from note`;
      }).pipe(Effect.provide(inDirectory(directory)));

      expect(notes).toEqual([{ body: "kept" }]);
    }),
  );

  it.effect("closes when work using it fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = path.join(directory, "lumkin.db");

      const error = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`create table note (body text not null)`;
        return yield* Effect.fail("stopped");
      }).pipe(Effect.provide(inDirectory(directory)), Effect.flip);

      expect(error).toBe("stopped");
      expect(yield* fs.exists(`${file}-wal`)).toBe(false);
    }),
  );
});
