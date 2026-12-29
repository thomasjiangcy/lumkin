import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Layer } from "effect";

import { ClaudeExecutable } from "#claude-code/executable.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Telegram } from "#connections/telegram.ts";
import { Control } from "#control/control.ts";
import { Embedding } from "#embedding/embedding.ts";
import { EmbeddingModel } from "#embedding/model.ts";
import { MovingFiles } from "#files/moving.ts";
import { Places } from "#files/places.ts";
import { host, port } from "#listening.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { Members } from "#member/members.ts";
import { Server } from "#server.ts";
import { TelegramGroupMembers } from "#telegram/group-members.ts";
import { Polling } from "#telegram/polling.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { LocalTranscription } from "#transcription/local/transcription.ts";
import { RemoveDeletedNooks } from "#nooks/removing.ts";
import { Chrome } from "#browser/chrome.ts";
import { BrowserPages } from "#browser/pages.ts";
import { NookChanges } from "#nooks/changes.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { NookProcesses } from "#nooks/processes.ts";
import * as Telemetry from "#telemetry.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  host,
  port,
  websocket: Config.succeed({ maxPayload: 1024 ** 2 }),
});

export const lumkinWith = ({
  telegram = Telegram.layer,
  google = GoogleSetup.layer,
  cloudflare = Cloudflare.layer,
  applePush = ApplePush.layer,
  localTranscription = LocalTranscription.layer.pipe(Layer.provideMerge(TranscriptionModels.layer)),
  embedding = Embedding.layer.pipe(Layer.provide(EmbeddingModel.layer)),
  chrome = Chrome.layer,
} = {}) =>
  Layer.mergeAll(Server, Polling, MovingFiles, RemoveDeletedNooks).pipe(
    Layer.provide(HttpServer),
    Layer.provide(Members.layer),
    Layer.provide(BrowserPages.layer),
    Layer.provide([NookDatabases.layer, NookProcesses.layer, chrome, NookChanges.layer]),
    Layer.provide(TelegramGroupMembers),
    Layer.provide([
      telegram,
      google,
      cloudflare,
      applePush,
      localTranscription,
      embedding,
      TranscriptionProblem.layer,
      Places.layer,
      JoinCodes.layerMemory,
    ]),
    Layer.provide(ClaudeExecutable.layerHere),
    Layer.provide(NodeHttpServer.layerHttpServices),
    Layer.provide(Control.layer),
    Layer.provide(Telemetry.layer),
  );

export const Lumkin = lumkinWith();
