import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Console, Duration, Effect, Layer } from "effect";
import { Command } from "effect/cli";

import { WatchQueue } from "#thread/queue.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { AnthropicApiKept } from "#connections/anthropic-api.ts";
import { ChatGptSignIn } from "#connections/chatgpt.ts";
import { GoogleAccounts } from "#connections/google.ts";
import { ClaudeCodeHere } from "#claude-code/program.ts";
import { ClaudePlanKept } from "#connections/claude-plan.ts";
import { layer as ClaudeConversations } from "#claude-code/model.ts";
import { Database } from "#database/database.ts";
import { EnvironmentsFromConfig } from "#environment/environments.ts";
import { Files } from "#files/local.ts";
import { linkLasts, newPasskeyLink } from "#login/links.ts";
import { publicUrl } from "#login/public-url.ts";
import { OpenAiApiKept } from "#connections/openai-api.ts";
import { ParallelKept } from "#connections/parallel.ts";
import { ConnectedModels } from "#model/models.ts";
import { ConnectedSearch } from "#search/connected.ts";
import { layer as Mcp } from "#mcp/servers.ts";
import { Outputs } from "#tools/outputs/local.ts";
import { Server } from "./server.ts";
import { Telemetry } from "./telemetry.ts";
import { toListeners } from "./updates.ts";
import { version } from "./version.ts";
import { Workers } from "./workers.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  // It's meant to sit behind a proxy that serves HTTPS, so by default only this machine reaches it.
  host: Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
});

// Later layers are released last, so telemetry still records everything else closing.
const Lumkin = Layer.mergeAll(Server.pipe(Layer.provide(HttpServer)), Workers, WatchQueue).pipe(
  // One Wakeup, one Updates and one Stops, shared by the server and the workers.
  Layer.provide([
    ConnectedModels,
    ConnectedSearch,
    Mcp,
    Outputs,
    Files,
    EnvironmentsFromConfig,
    inProcess,
    toListeners,
    toWorkers,
  ]),
  // One of each for the server, where the owner connects them, and the model, which uses them.
  // The Claude Code conversations outlive each step, like the sign-ins.
  Layer.provide(ClaudeConversations()),
  Layer.provide([
    ChatGptSignIn,
    GoogleAccounts,
    OpenAiApiKept,
    AnthropicApiKept,
    ClaudePlanKept,
    ParallelKept,
    ClaudeCodeHere,
  ]),
  Layer.provide(Database),
  Layer.provide(Telemetry),
);

const serve = Command.make("serve", {}, () => Layer.launch(Lumkin)).pipe(
  Command.withDescription("Runs the server until it is stopped."),
);

// Only the link goes to stdout, so that a script can take it with $(lumkin init).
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

/** What can be done with Lumkin on the machine it runs on. */
export const cli = Command.make("lumkin").pipe(
  Command.withSubcommands([serve, init, printVersion]),
);
