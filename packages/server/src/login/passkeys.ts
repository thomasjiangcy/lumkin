import { Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Device, Passkey } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";

export const passkeysOf = Effect.fn("login.passkeysOf")(function* (memberId: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      ...Passkey.fields,
      device: Schema.NullOr(Schema.fromJsonString(Device)),
      unconfirmed: Schema.BooleanFromBit,
    }),
    execute: (id) => control`
      select credential_id as id, device, created_at as madeAt, last_used_at as lastUsedAt,
        unconfirmed is not null as unconfirmed
      from passkeys where member_id = ${id}
      order by coalesce(last_used_at, created_at) desc, rowid desc
    `,
  });

  return yield* find(memberId);
});
