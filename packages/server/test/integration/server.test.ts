import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, FileSystem, Layer, Scope } from "effect";
import { HttpClient } from "effect/http";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { Places } from "#files/places.ts";
import { ModelKeys } from "#connections/model-keys.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Online } from "#machines/online.ts";
import { Models } from "#model/models.ts";
import { Member } from "#member/member.ts";
import { Database } from "#database/database.ts";
import { NoSnapshots } from "./local-workspaces.ts";
import {
  LocalGoogle,
  BundledClaudeCode,
  Owner,
  ServerCalendars,
  ServerNooks,
  ServerConnectors,
  ServerDatabase,
  ServerSearch,
  ServerEmbedding,
  ServerTranscription,
  channelsWith,
  Servers,
} from "./new-database.ts";
import * as LocalFiles from "#files/local.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { Telegram } from "#telegram/telegram.ts";
import { ServerForOne } from "./one-person.ts";

const TemporaryData = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return ConfigProvider.layer(
    ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory, LUMKIN_URL: "http://localhost" }),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const TemporaryMember = Layer.effect(
  Member,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return { id: "someone", folder: yield* fs.makeTempDirectoryScoped() };
  }),
).pipe(Layer.provide(NodeFileSystem.layer));

const DefaultModel = ServerConnectors.pipe(
  Layer.provideMerge(Models.layer),
  Layer.provide(ClaudeConversations.layer()),
  Layer.provideMerge(
    Layer.mergeAll(
      ChatGpt.layer,
      OpenAiApi.layer,
      ModelKeys.layer,
      AnthropicApi.layer,
      ClaudePlan.layer,
      ServerSearch,
      Online.layerMemory,
      ServerEmbedding,
      ServerTranscription,
      Places.layer,
      channelsWith(Telegram.layer),
      ServerCalendars,
      Servers.pipe(Layer.provideMerge(LocalGoogle)),
      BundledClaudeCode,
    ),
  ),
);

const TestServer = ServerForOne.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provide([ServerDatabase, LocalFiles.layer, inProcess, toListeners, toWorkers]),
  Layer.provide(Owner),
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
      Layer.mergeAll(ServerNooks, ApplePush.layer, NoSnapshots).pipe(
        Layer.provideMerge(Database),
        Layer.provideMerge(Owner),
        Layer.provide(TemporaryData),
      ),
      databaseScope,
    );
    yield* Scope.close(databaseScope, Exit.void);

    yield* Effect.gen(function* () {
      const response = yield* HttpClient.get("/health");

      expect(response.status).toBe(503);
    }).pipe(
      Effect.provide(
        ServerForOne.pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provide([DefaultModel, LocalFiles.layer, inProcess, toListeners, toWorkers]),
          Layer.provide(TemporaryMember),
          Layer.provide(TemporaryData),
        ),
      ),
      Effect.provideContext(database),
    );
  }),
);
