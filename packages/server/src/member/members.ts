import { Context, Duration, Effect, Layer, LayerMap, Option, RcMap, Scope } from "effect";
import type { SqlClient } from "effect/sql";

import { memberIds } from "#control/members.ts";
import type { CalendarSync } from "#calendar/sync.ts";
import type { FileStore } from "#files/store.ts";
import type { MachineSessions } from "#machines/sessions.ts";
import type { Inbox } from "#telegram/inbox.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import type { MemberApp } from "./app.ts";
import { MemberLumkin } from "./lumkin.ts";
import { Member } from "./member.ts";

export type Opened =
  | MemberApp
  | FileStore
  | SqlClient.SqlClient
  | Updates
  | Wakeup
  | Inbox
  | MachineSessions
  | CalendarSync;

export class Members extends Context.Service<
  Members,
  {
    readonly open: (id: string) => Effect.Effect<Context.Context<Opened>, never, Scope.Scope>;
    readonly opened: Effect.Effect<ReadonlyArray<Context.Context<Opened>>, never, Scope.Scope>;
  }
>()("lumkin/Members") {
  static readonly layer = Layer.effect(
    Members,
    Effect.gen(function* () {
      const lumkins = yield* LayerMap.make(
        (id: string) => Layer.fresh(MemberLumkin.pipe(Layer.provide(Member.layer(id)))),
        { idleTimeToLive: Duration.infinity },
      );

      const program = yield* Effect.context();
      const open = (id: string) =>
        lumkins
          .contextEffect(id)
          .pipe(
            Effect.updateContext((visitor: Context.Context<Scope.Scope>) =>
              Context.add(program, Scope.Scope, Context.get(visitor, Scope.Scope)),
            ),
          );

      yield* Effect.forEach(yield* memberIds, (id) => Effect.scoped(open(id)), {
        discard: true,
      });

      return {
        open: (id) => Effect.orDie(open(id)),
        opened: Effect.gen(function* () {
          const ids = Array.from(yield* RcMap.keys(lumkins.rcMap));
          const found = yield* Effect.forEach(ids, (id) => lumkins.contextEffectOption(id));

          return found.flatMap(Option.toArray);
        }).pipe(Effect.orDie),
      };
    }),
  );
}
