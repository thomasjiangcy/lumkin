import { Clock, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { accountsOf } from "#control/linked.ts";
import { isMissing, isRelayed, pushDevicesOf } from "#control/push-devices.ts";
import { Channels, connectedNow } from "#external/channel.ts";
import { Member } from "#member/member.ts";
import { isInApp } from "#thread/kind.ts";

const Chat = Schema.Struct({
  place: Schema.String,
  externalId: Schema.NullOr(Schema.String),
  threadId: Id,
});

const privateChats = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const written = sql`events.type = 'input' and events.data ->> 'automationId' is null`;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Chat,
    execute: () => sql`
      select place, externalId, threadId from (
        select 'app' as place, null as externalId, id as threadId, (
          select max(events.seq) from events join threads on threads.id = events.thread_id
          where ${written} and ${sql.literal(isInApp)}
        ) as wrote
        from threads as mains where main = 1
        union all
        select provider, external_id, thread_id, (
          select max(events.seq) from events
          where events.thread_id = external_threads.thread_id and ${written}
        )
        from external_threads where audience = 'private' and blocked_at is null
      ) order by wrote desc
    `,
  });

  return yield* find(undefined);
});

const appNotifies = Effect.gen(function* () {
  const { id } = yield* Member;
  const { key, accepted } = yield* ApplePush;
  const hasKey = Option.isSome(yield* key);
  const now = yield* Clock.currentTimeMillis;
  const devices = (yield* pushDevicesOf(id)).filter((device) => !isMissing(device, now));
  const working = yield* Effect.filter(devices, (device) =>
    isRelayed(device) ? Effect.succeed(true) : Effect.map(accepted(device), (yes) => yes && hasKey),
  );

  return working.length > 0;
});

export const reachable = Effect.gen(function* () {
  const chats = yield* privateChats;
  const inApp = yield* appNotifies;
  const working = (yield* connectedNow(yield* Channels)).map(({ provider }) => provider);
  const accounts = yield* Effect.flatMap(Member, ({ id }) => accountsOf(id));

  return chats.filter(({ place, externalId }) =>
    place === "app"
      ? inApp
      : working.includes(place) &&
        accounts.some((each) => each.provider === place && each.externalId === externalId),
  );
});
