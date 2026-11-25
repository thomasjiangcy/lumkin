import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Config, Layer } from "effect";

import { Database } from "./database.ts";
import { Server } from "./server.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  // There is no login yet, so only this machine can reach the server.
  host: Config.succeed("127.0.0.1"),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
});

Server.pipe(Layer.provide(HttpServer), Layer.provide(Database), Layer.launch, NodeRuntime.runMain);
