import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import type { SqlClient } from "effect/sql";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { Google } from "#connections/google.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#connections/telegram.ts";
import { McpServers } from "#mcp/servers.ts";
import { Models } from "#model/models.ts";
import * as ConnectedSearch from "#search/connected.ts";
import { startThread } from "#thread/threads.ts";
import { Database } from "#database/database.ts";

const anotherThread = Layer.effectDiscard(startThread());

/**
 * `layer`, keeping its data in a new temporary folder. Its database starts with two empty
 * threads: the main one, 1, and another, 2. Its settings are given to what is built on it too.
 */
export const inNewDataDirectory = <A, E, R>(layer: Layer.Layer<A | SqlClient.SqlClient, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    return Layer.provideMerge(anotherThread, layer).pipe(
      // Ahead of the environment, which still gives the rest, such as `PATH` for commands.
      Layer.provideMerge(
        ConfigProvider.layerAdd(
          ConfigProvider.fromUnknown({
            LUMKIN_DATA_DIR: directory,
            LUMKIN_URL: "http://localhost",
          }),
          { asPrimary: true },
        ),
      ),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

export const NewDatabase = inNewDataDirectory(Database);

/**
 * The database, with what the server keeps in it besides: the connections, and the model and web
 * search they connect, as Lumkin has them. Nothing here connects one, so neither is ever asked.
 * Claude Code comes too, unasked.
 */
/**
 * Web search as Lumkin has it, asking Parallel's API at `parallelUrl`, or Parallel itself. Nothing
 * is connected until a test connects it.
 */
export const searchAt = (parallelUrl?: string) =>
  ConnectedSearch.layerAt(parallelUrl).pipe(Layer.provideMerge(Parallel.layer));

export const ServerSearch = searchAt();

export const ServerDatabase = Models.layer.pipe(
  Layer.provide(ClaudeConversations.layer()),
  Layer.provideMerge(
    Layer.mergeAll(
      ChatGpt.layer,
      OpenAiApi.layer,
      AnthropicApi.layer,
      ClaudePlan.layer,
      ServerSearch,
      McpServers.layer.pipe(Layer.provideMerge(Google.layer)),
      ClaudeCode.layer,
      Telegram.layer,
    ),
  ),
  Layer.provideMerge(Database),
);
