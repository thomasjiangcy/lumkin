import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it, layer } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, FileSystem, Layer, Scope } from "effect";
import { HttpClient } from "effect/http";

import { Database } from "./database.ts";
import { Server } from "./server.ts";

const TemporaryData = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }));
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const TestServer = Server.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide(Database),
  Layer.provide(TemporaryData),
);

layer(TestServer)("server", (it) => {
  it.effect("reports that it is healthy", () =>
    Effect.gen(function* () {
      const response = yield* HttpClient.get("/health");

      expect(response.status).toBe(200);
      expect(yield* response.json).toEqual({ status: "ok" });
    }),
  );
});

it.effect("reports that it is unavailable when the database is closed", () =>
  Effect.gen(function* () {
    const databaseScope = yield* Scope.make();
    const database = yield* Layer.buildWithScope(
      Database.pipe(Layer.provide(TemporaryData)),
      databaseScope,
    );
    yield* Scope.close(databaseScope, Exit.void);

    yield* Effect.gen(function* () {
      const response = yield* HttpClient.get("/health");

      expect(response.status).toBe(503);
    }).pipe(
      Effect.provide(Server.pipe(Layer.provideMerge(NodeHttpServer.layerTest))),
      Effect.provideContext(database),
    );
  }),
);
