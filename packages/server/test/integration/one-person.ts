import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { ConfigProvider, Effect, Layer } from "effect";

import * as LocalFiles from "#files/local.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { MachineSessions } from "#machines/sessions.ts";
import { MemberApp } from "#member/app.ts";
import { Members, type Opened } from "#member/members.ts";
import { Server } from "#server.ts";
import { Inbox } from "#telegram/inbox.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { inNewDataDirectory, NewWorkspace, ServerDatabase } from "./new-database.ts";

const OnlyMember = Layer.effect(
  Members,
  Effect.map(Effect.context<Opened>(), (lumkin) => ({
    open: () => Effect.succeed(lumkin),
    opened: Effect.succeed([lumkin]),
  })),
).pipe(Layer.provide([MemberApp.layer, Inbox.layer, MachineSessions.layer]));

export const ServerForOne = Server.pipe(
  Layer.provideMerge(OnlyMember),
  Layer.provideMerge(
    NewWorkspace.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv()))),
  ),
  Layer.provideMerge(JoinCodes.layerMemory),
);

export const ServedLumkin = ServerForOne.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provideMerge(
    Layer.mergeAll(
      inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
      inProcess,
      toListeners,
      toWorkers,
    ),
  ),
);
