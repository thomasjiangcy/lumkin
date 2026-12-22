import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Layer } from "effect";

import { Control } from "#control/control.ts";
import { Members } from "#member/members.ts";
import { Server } from "#server.ts";
import * as Telemetry from "#telemetry.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  host: Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
  websocket: Config.succeed({ maxPayload: 1024 ** 2 }),
});

export const Lumkin = Server.pipe(
  Layer.provide(HttpServer),
  Layer.provide(Members.layer),
  Layer.provide(NodeHttpServer.layerHttpServices),
  Layer.provide(Control.layer),
  Layer.provide(Telemetry.layer),
);
