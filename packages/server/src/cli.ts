import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Console, Layer } from "effect";
import { Command } from "effect/cli";

import { WatchInbox } from "#conversation/inbox.ts";
import { inProcess } from "#conversation/wakeup.ts";
import { Database } from "#database/database.ts";
import { EnvironmentsFromConfig } from "#environment/environments.ts";
import { Files } from "#files/local.ts";
import { ModelFromConfig } from "#model/model.ts";
import { Outputs } from "#tools/outputs/local.ts";
import { Server } from "./server.ts";
import { Telemetry } from "./telemetry.ts";
import { version } from "./version.ts";
import { Workers } from "./workers.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  // There is no login yet, so by default only this machine can reach the server.
  host: Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
});

// Later layers are released last, so telemetry still records everything else closing.
const Lumkin = Layer.mergeAll(Server.pipe(Layer.provide(HttpServer)), Workers, WatchInbox).pipe(
  // One Wakeup, shared by the server and the workers.
  Layer.provide([ModelFromConfig, Outputs, Files, EnvironmentsFromConfig, inProcess]),
  Layer.provide(Database),
  Layer.provide(Telemetry),
);

const serve = Command.make("serve", {}, () => Layer.launch(Lumkin)).pipe(
  Command.withDescription("Runs the server until it is stopped."),
);

const printVersion = Command.make("version", {}, () => Console.log(version)).pipe(
  Command.withDescription("Prints which release this is."),
);

/** What can be done with Lumkin on the machine it runs on. */
export const cli = Command.make("lumkin").pipe(Command.withSubcommands([serve, printVersion]));
