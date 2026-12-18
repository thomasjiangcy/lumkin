import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Console, Duration, Effect, Layer } from "effect";
import { Command } from "effect/cli";

import { WatchQueue } from "#thread/queue.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { Google } from "#connections/google.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { Database } from "#database/database.ts";
import { EnvironmentsFromConfig } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { linkLasts, newPasskeyLink } from "#login/links.ts";
import { publicUrl } from "#login/public-url.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#connections/telegram.ts";
import { Delivery } from "#telegram/delivery.ts";
import { Polling } from "#telegram/polling.ts";
import { Models } from "#model/models.ts";
import * as ConnectedSearch from "#search/connected.ts";
import { McpServers } from "#mcp/servers.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { FileSources } from "#files/sources.ts";
import { telegramFiles } from "#telegram/files.ts";
import { Server } from "./server.ts";
import * as Telemetry from "./telemetry.ts";
import { toListeners } from "./updates.ts";
import { version } from "./version.ts";
import { Workers } from "./workers.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  host: Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
});

const Lumkin = Layer.mergeAll(
  Server.pipe(Layer.provide(HttpServer)),
  Workers,
  WatchQueue,
  Polling,
  Delivery,
).pipe(
  Layer.provide([
    Models.layer,
    ConnectedSearch.layer,
    McpServers.layer,
    LocalOutputs.layer,
    LocalFiles.layer,
    FileSources.layerFrom(telegramFiles),
    EnvironmentsFromConfig,
    inProcess,
    toListeners,
    toWorkers,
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
  Layer.provide(Telemetry.layer),
);

const serve = Command.make("serve", {}, () => Layer.launch(Lumkin)).pipe(
  Command.withDescription("Runs the server until it is stopped."),
);

const init = Command.make("init", {}, () =>
  Effect.gen(function* () {
    const link = yield* newPasskeyLink(yield* publicUrl);

    yield* Console.error(
      `Open this link within ${Duration.toMinutes(linkLasts)} minutes to create a passkey and become ` +
        "Lumkin's owner. It works once, while lumkin serve is running.",
    );
    yield* Console.log(link);
  }).pipe(Effect.provide(Database)),
).pipe(Command.withDescription("Prints a one-time link to set up Lumkin's owner."));

const printVersion = Command.make("version", {}, () => Console.log(version)).pipe(
  Command.withDescription("Prints which release this is."),
);

export const cli = Command.make("lumkin").pipe(
  Command.withSubcommands([serve, init, printVersion]),
);
