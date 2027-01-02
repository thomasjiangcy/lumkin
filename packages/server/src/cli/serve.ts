import { createServer } from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Duration, Effect, Layer } from "effect";

import { Backups } from "#backups/backups.ts";
import { MakingBackups } from "#backups/making.ts";
import { TellAboutBackups } from "#backups/telling.ts";
import { Restic } from "#backups/restic.ts";
import { refuseUnfinished } from "#backups/restoring.ts";
import { ClaudeExecutable } from "#claude-code/executable.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { PushRelay } from "#connections/push-relay.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Telegram } from "#telegram/telegram.ts";
import { WhatsApp } from "#whatsapp/whatsapp.ts";
import { Control } from "#control/control.ts";
import { dataDirectory } from "#data-directory.ts";
import { Draining } from "#draining.ts";
import { Embedding } from "#embedding/embedding.ts";
import { EmbeddingModel } from "#embedding/model.ts";
import { Workspaces } from "#environment/workspaces.ts";
import { MovingFiles } from "#files/moving.ts";
import { Places } from "#files/places.ts";
import { host, port } from "#listening.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { Online } from "#machines/online.ts";
import { Listening } from "#external/listening.ts";
import { SharedBrowsing } from "#member/browsers.ts";
import { MemberChannels, VisitorAccounts } from "#member/channels.ts";
import { Members } from "#member/members.ts";
import { OtherLumkins } from "#member/others.ts";
import { ReleaseNotices } from "#releases/notices.ts";
import { UpdateRequests } from "#releases/requests.ts";
import { WatchReleases } from "#releases/watch.ts";
import { Server } from "#server.ts";
import { GroupMembers } from "#external/group-members.ts";
import { NookSetups } from "#external/nook-setups.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { LocalTranscription } from "#transcription/local/transcription.ts";
import { RemoveDeletedNooks } from "#nooks/removing.ts";
import { Chrome } from "#browser/chrome.ts";
import { NookChanges } from "#nooks/changes.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { RecordImages } from "#snapshots/images.ts";
import { SnapshotPackages } from "#snapshots/packages.ts";
import { version } from "#version.ts";
import { TellAboutServer } from "#server-condition/telling.ts";
import * as Telemetry from "#telemetry.ts";

const HttpServer = NodeHttpServer.layerConfig(createServer, {
  host,
  port,
  websocket: Config.succeed({ maxPayload: 1024 ** 2 }),
  gracefulShutdownTimeout: Config.succeed(Duration.seconds(2)),
});

export const lumkinWith = ({
  telegram = Telegram.layer,
  whatsApp = WhatsApp.layer,
  google = GoogleSetup.layer,
  cloudflare = Cloudflare.layer,
  applePush = ApplePush.layer,
  pushRelay = PushRelay.layer,
  localTranscription = LocalTranscription.layer.pipe(Layer.provideMerge(TranscriptionModels.layer)),
  embedding = Embedding.layer.pipe(Layer.provide(EmbeddingModel.layer)),
  chrome = Chrome.layer,
  restic = Restic.layer,
  workspaces = Workspaces.layerHere,
  running = version,
} = {}) =>
  Layer.mergeAll(
    Server,
    Listening,
    MovingFiles,
    RemoveDeletedNooks,
    WatchReleases,
    MakingBackups,
    TellAboutBackups,
    TellAboutServer,
    RecordImages,
  ).pipe(
    Layer.provide(HttpServer),
    Layer.provide(Members.layer),
    Layer.provide(SharedBrowsing),
    Layer.provide([NookDatabases.layer, NookProcesses.layer, chrome, NookChanges.layer]),
    Layer.provide([GroupMembers.layer, NookSetups.layer, OtherLumkins.layerMemory]),
    Layer.provide([MemberChannels, VisitorAccounts]),
    Layer.provide([
      telegram,
      whatsApp,
      google,
      cloudflare,
      applePush,
      pushRelay,
      localTranscription,
      embedding,
      TranscriptionProblem.layer,
      Places.layer,
      Backups.layer.pipe(Layer.provide(restic)),
      ReleaseNotices.layerFor(running).pipe(Layer.provide(UpdateRequests.layerFor(running))),
      JoinCodes.layerMemory,
      Online.layerMemory,
      workspaces,
    ]),
    Layer.provide([ClaudeExecutable.layerHere, SnapshotPackages.layer]),
    Layer.provide(NodeHttpServer.layerHttpServices),
    Layer.provide(Control.layer),
    Layer.provide(Telemetry.layer),
  );

export const Lumkin = lumkinWith();

const toldAgain = Effect.callback<void>((resume) => {
  const told = () => resume(Effect.void);

  process.once("SIGINT", told).once("SIGTERM", told);

  return Effect.sync(() => process.off("SIGINT", told).off("SIGTERM", told));
});

const untilStopped = Effect.flatMap(Draining, ({ drain }) =>
  Effect.onInterrupt(Effect.never, () => Effect.raceFirst(drain, toldAgain)),
);

export const serve = Effect.gen(function* () {
  yield* refuseUnfinished(yield* dataDirectory);
  yield* Layer.build(Lumkin);

  return yield* untilStopped;
}).pipe(Effect.scoped);
