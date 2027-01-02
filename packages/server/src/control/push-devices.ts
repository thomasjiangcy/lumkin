import { Clock, Duration, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import type { PushDevice } from "@lumkin/api/notifications.ts";
import { hashOf } from "#login/links.ts";
import { Control } from "./control.ts";

const Environment = Schema.Struct({ team: Schema.String, sandbox: Schema.BooleanFromBit });
const Direct = Schema.Struct({ token: Schema.String, app: Schema.String, ...Environment.fields });
const Relayed = Schema.Struct({ address: Schema.String });

const about = {
  id: Schema.String,
  key: Schema.String,
  missedAt: Schema.NullOr(Schema.Int),
  createdAt: Schema.Int,
  trusted: Schema.BooleanFromBit,
};
const Kept = Schema.Union([
  Schema.Struct({ ...Relayed.fields, ...about }),
  Schema.Struct({ ...Direct.fields, ...about }),
]);
export type KeptDevice = typeof Kept.Type;

export const isRelayed = <Device extends object>(
  device: Device,
): device is Extract<Device, { readonly address: string }> => "address" in device;

export const keepPushDevice = Effect.fn("pushDevices.keep")(function* (
  session: string,
  device: typeof PushDevice.Type,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const { address, token, app, team, sandbox } = isRelayed(device)
    ? { address: device.address, token: null, app: null, team: null, sandbox: null }
    : { ...device, address: null, sandbox: device.sandbox ? 1 : 0 };

  yield* control.withTransaction(
    Effect.gen(function* () {
      yield* control`
        delete from push_devices where (token = ${token} or key = ${device.key})
          and session_id not in (select id from sessions where token_hash = ${hashOf(session)})
      `;
      yield* control`
        insert into push_devices (session_id, address, token, app, team, sandbox, key, created_at)
        select id, ${address}, ${token}, ${app}, ${team}, ${sandbox}, ${device.key}, ${now}
        from sessions where token_hash = ${hashOf(session)}
        on conflict (session_id) do update set address = excluded.address,
          token = excluded.token, app = excluded.app, team = excluded.team,
          sandbox = excluded.sandbox, key = excluded.key,
          missed_at = iif(
            address is excluded.address and token is excluded.token, missed_at, null
          )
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

export const pushDeviceGone = Effect.fn("pushDevices.gone")(function* (device: KeptDevice) {
  const control = yield* Control;

  yield* isRelayed(device)
    ? control`delete from push_devices where address = ${device.address}`
    : control`delete from push_devices where token = ${device.token}`;
});

const missesFor = Duration.toMillis("1 day");

export const isMissing = ({ missedAt }: KeptDevice, now: number) =>
  missedAt !== null && missedAt + missesFor > now;

export const pushDeviceMissed = Effect.fn("pushDevices.missed")(function* (
  { id }: KeptDevice,
  at: number | null,
) {
  const control = yield* Control;

  yield* control`update push_devices set missed_at = ${at} where session_id = ${id}`;
});

export const pushDevicesOf = Effect.fn("pushDevices.of")(function* (memberId: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findAll({
    Request: Schema.String,
    Result: Kept,
    execute: (id) => control`
      with working as (select id, seq from sessions where member_id = ${id} and expires_at > ${now})
      select working.id, address, token, app, team, sandbox, key, missed_at as missedAt,
        push_devices.created_at as createdAt,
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
    Result: Schema.Union([Relayed, Environment]),
    execute: (hash) => control`
      select address, team, sandbox from push_devices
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
    Result: Direct,
    execute: (team) => control`
      select min(token) as token, app, team, sandbox from push_devices
      join sessions on sessions.id = push_devices.session_id
      where team = ${team} and expires_at > ${now}
      group by app, team, sandbox
    `,
  });

  return yield* find(team);
});
