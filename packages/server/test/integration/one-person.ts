import { Effect, Layer } from "effect";

import { JoinCodes } from "#machines/join-codes.ts";
import { MachineSessions } from "#machines/sessions.ts";
import { MemberApp } from "#member/app.ts";
import { Members, type Opened } from "#member/members.ts";
import { Server } from "#server.ts";
import { Inbox } from "#telegram/inbox.ts";

const OnlyMember = Layer.effect(
  Members,
  Effect.map(Effect.context<Opened>(), (lumkin) => ({
    open: () => Effect.succeed(lumkin),
    opened: Effect.succeed([lumkin]),
  })),
).pipe(Layer.provide([MemberApp.layer, Inbox.layer, MachineSessions.layer]));

export const ServerForOne = Server.pipe(
  Layer.provideMerge(OnlyMember),
  Layer.provideMerge(JoinCodes.layerMemory),
);
