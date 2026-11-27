import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Config, Layer } from "effect";

import { Database } from "#database/database.ts";
import { EnvironmentsFromConfig } from "#environment/environments.ts";
import { ModelFromConfig } from "#model/model.ts";
import { Outputs } from "#tools/outputs/local.ts";
import { Server } from "./server.ts";
import { Telemetry } from "./telemetry.ts";
import { Workers } from "./workers.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  // There is no login yet, so only this machine can reach the server.
  host: Config.succeed("127.0.0.1"),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
});

// Later layers are released last, so telemetry still records everything else closing.
Layer.merge(Server.pipe(Layer.provide(HttpServer)), Workers).pipe(
  Layer.provide([ModelFromConfig, Outputs, EnvironmentsFromConfig]),
  Layer.provide(Database),
  Layer.provide(Telemetry),
  Layer.launch,
  NodeRuntime.runMain,
);
