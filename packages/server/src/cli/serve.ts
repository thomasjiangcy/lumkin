import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Layer } from "effect";

import { RunAutomations } from "#automations/runs.ts";
import { WatchQueue } from "#thread/queue.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { Google } from "#connections/google.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { Control } from "#control/control.ts";
import { MemberFolder } from "#control/member-folder.ts";
import { Database } from "#database/database.ts";
import { localInData } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#connections/telegram.ts";
import { Delivery } from "#telegram/delivery.ts";
import { Polling } from "#telegram/polling.ts";
import { Models } from "#model/models.ts";
import * as ConnectedSearch from "#search/connected.ts";
import { Online } from "#machines/online.ts";
import { McpServers } from "#mcp/servers.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { FileSources } from "#files/sources.ts";
import { telegramFiles } from "#telegram/files.ts";
import { Server } from "#server.ts";
import * as Telemetry from "#telemetry.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  host: Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
  websocket: Config.succeed({ maxPayload: 1024 ** 2 }),
});

export const Lumkin = Layer.mergeAll(
  Server.pipe(Layer.provide(HttpServer)),
  Workers,
  WatchQueue,
  Polling,
  Delivery,
  RunAutomations,
).pipe(
  Layer.provide([
    Models.layer,
    ConnectedSearch.layer,
    McpServers.layer,
    LocalOutputs.layer,
    LocalFiles.layer,
    FileSources.layerFrom(telegramFiles),
    localInData,
    inProcess,
    toListeners,
    toWorkers,
    Online.layerMemory,
  ]),
  Layer.provide(ClaudeConversations.layer()),
  Layer.provide([
    ChatGpt.layer,
    Google.layer,
    OpenAiApi.layer,
    AnthropicApi.layer,
    ClaudePlan.layer,
    Parallel.layer,
    Telegram.layer,
    ClaudeCode.layerHere,
  ]),
  Layer.provide(Database),
  Layer.provide(MemberFolder.layerOwner),
  Layer.provide(Control.layer),
  Layer.provide(Telemetry.layer),
);
