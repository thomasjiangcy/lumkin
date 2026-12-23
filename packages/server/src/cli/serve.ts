import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Layer } from "effect";

import { ClaudeExecutable } from "#claude-code/executable.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Telegram } from "#connections/telegram.ts";
import { Control } from "#control/control.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { Members } from "#member/members.ts";
import { Server } from "#server.ts";
import { Polling } from "#telegram/polling.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { LocalTranscription } from "#transcription/local/transcription.ts";
import * as Telemetry from "#telemetry.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  host: Config.String("LUMKIN_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("LUMKIN_PORT").pipe(Config.withDefault(4000)),
  websocket: Config.succeed({ maxPayload: 1024 ** 2 }),
});

export const lumkinWith = ({
  telegram = Telegram.layer,
  google = GoogleSetup.layer,
  cloudflare = Cloudflare.layer,
  localTranscription = LocalTranscription.layer.pipe(Layer.provideMerge(TranscriptionModels.layer)),
} = {}) =>
  Layer.merge(Server, Polling).pipe(
    Layer.provide(HttpServer),
    Layer.provide(Members.layer),
    Layer.provide([
      telegram,
      google,
      cloudflare,
      localTranscription,
      TranscriptionProblem.layer,
      JoinCodes.layerMemory,
    ]),
    Layer.provide(ClaudeExecutable.layerHere),
    Layer.provide(NodeHttpServer.layerHttpServices),
    Layer.provide(Control.layer),
    Layer.provide(Telemetry.layer),
  );

export const Lumkin = lumkinWith();
