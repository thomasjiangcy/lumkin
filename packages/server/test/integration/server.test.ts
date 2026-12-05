import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, FileSystem, Layer, Scope } from "effect";
import { HttpClient } from "effect/http";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { AnthropicApiKept } from "#connections/anthropic-api.ts";
import { ClaudeCodeBundled } from "#claude-code/program.ts";
import { ClaudePlanKept } from "#connections/claude-plan.ts";
import { layer as ClaudeConversations } from "#claude-code/model.ts";
import { ChatGptSignIn } from "#connections/chatgpt.ts";
import { GoogleAccounts } from "#connections/google.ts";
import { OpenAiApiKept } from "#connections/openai-api.ts";
import { ConnectedModels } from "#model/models.ts";
import { Database } from "#database/database.ts";
import { ServerDatabase, ServerSearch } from "./new-database.ts";
import { Files } from "#files/local.ts";
import { Server } from "#server.ts";

const TemporaryData = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return ConfigProvider.layer(
    ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory, LUMKIN_URL: "http://localhost" }),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const DefaultModel = ConnectedModels.pipe(
  Layer.provide(ClaudeConversations()),
  Layer.provideMerge(
    Layer.mergeAll(
      ChatGptSignIn,
      OpenAiApiKept,
      AnthropicApiKept,
      ClaudePlanKept,
      ServerSearch,
      GoogleAccounts,
      ClaudeCodeBundled,
    ),
  ),
);

const TestServer = Server.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide([ServerDatabase, Files, inProcess, toListeners, toWorkers]),
  Layer.provide(TemporaryData),
);

it.live("reports that it is healthy", () =>
  Effect.gen(function* () {
    const response = yield* HttpClient.get("/health");

    expect(response.status).toBe(200);
    expect(yield* response.json).toEqual({ status: "ok" });
  }).pipe(Effect.provide(TestServer)),
);

it.live("reports that it is unavailable when the database is closed", () =>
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
      Effect.provide(
        Server.pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provide([DefaultModel, Files, inProcess, toListeners, toWorkers]),
          Layer.provide(TemporaryData),
        ),
      ),
      Effect.provideContext(database),
    );
  }),
);
