import { Effect, Layer } from "effect";

import { MemberApp } from "#member/app.ts";
import { Members, type Opened } from "#member/members.ts";
import { Server } from "#server.ts";

const OnlyMember = Layer.effect(
  Members,
  Effect.map(Effect.context<Opened>(), (lumkin) => ({
    open: () => Effect.succeed(lumkin),
    opened: Effect.succeed([lumkin]),
  })),
).pipe(Layer.provide(MemberApp.layer));

export const ServerForOne = Server.pipe(Layer.provide(OnlyMember));
