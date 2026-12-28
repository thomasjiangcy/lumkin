import { Clock, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { PushDevice } from "@lumkin/api/notifications.ts";
import { hashOf } from "#login/links.ts";
import { Control } from "./control.ts";

const Kept = Schema.Struct({
  ...PushDevice.fields,
  sandbox: Schema.BooleanFromBit,
  createdAt: Schema.Int,
  trusted: Schema.BooleanFromBit,
});
export type KeptDevice = typeof Kept.Type;

const Environment = Schema.Struct({ team: Schema.String, sandbox: Schema.BooleanFromBit });

export const keepPushDevice = Effect.fn("pushDevices.keep")(function* (
  session: string,
  { token, app, team, sandbox, key }: typeof PushDevice.Type,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control.withTransaction(
    Effect.gen(function* () {
      yield* control`
        delete from push_devices where token = ${token}
          and session_id not in (select id from sessions where token_hash = ${hashOf(session)})
      `;
      yield* control`
        insert into push_devices (session_id, token, app, team, sandbox, key, created_at)
        select id, ${token}, ${app}, ${team}, ${sandbox ? 1 : 0}, ${key}, ${now}
        from sessions where token_hash = ${hashOf(session)}
        on conflict (session_id) do update set token = excluded.token, app = excluded.app,
          team = excluded.team, sandbox = excluded.sandbox, key = excluded.key
      `;
    }),
  );
});

export const forgetPushDevice = Effect.fn("pushDevices.forget")(function* (session: string) {
  const control = yield* Control;

  yield* control`
    delete from push_devices
    where session_id in (select id from sessions where token_hash = ${hashOf(session)})
  `;
});

export const pushDeviceGone = Effect.fn("pushDevices.gone")(function* (token: string) {
  const control = yield* Control;

  yield* control`delete from push_devices where token = ${token}`;
});

export const pushDevicesOf = Effect.fn("pushDevices.of")(function* (memberId: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findAll({
    Request: Schema.String,
    Result: Kept,
    execute: (id) => control`
      with working as (select id, seq from sessions where member_id = ${id} and expires_at > ${now})
      select token, app, team, sandbox, key, push_devices.created_at as createdAt,
        working.seq = (select min(seq) from working) or not exists (
          select 1 from new_sign_ins where session_id = working.id and answer is null
        ) as trusted
      from push_devices join working on working.id = push_devices.session_id
      order by working.seq
    `,
  });

  return yield* find(memberId);
});

export const pushDeviceOf = Effect.fn("pushDevices.ofSession")(function* (session: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Environment,
    execute: (hash) => control`
      select team, sandbox from push_devices
      join sessions on sessions.id = push_devices.session_id
      where token_hash = ${hash}
    `,
  });

  return yield* find(hashOf(session));
});

export const environmentsOf = Effect.fn("pushDevices.environments")(function* (team: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findAll({
    Request: Schema.String,
    Result: Schema.Struct({
      token: Schema.String,
      app: Schema.String,
      ...Environment.fields,
    }),
    execute: (team) => control`
      select min(token) as token, app, team, sandbox from push_devices
      join sessions on sessions.id = push_devices.session_id
      where team = ${team} and expires_at > ${now}
      group by app, team, sandbox
    `,
  });

  return yield* find(team);
});
