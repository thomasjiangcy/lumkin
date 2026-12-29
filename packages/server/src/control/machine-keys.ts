import { Clock, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "./control.ts";

const bytesOf = (publicKey: string) => Buffer.from(publicKey, "base64url");

export const keyOwner = Effect.fn("machineKeys.owner")(function* (publicKey: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.Uint8Array,
    Result: Schema.Struct({ memberId: Id }),
    execute: (key) =>
      control`select member_id as memberId from machine_keys where public_key = ${key}`,
  });

  return Option.map(yield* find(bytesOf(publicKey)), ({ memberId }) => memberId);
});

export const recordKey = Effect.fn("machineKeys.record")(function* (
  publicKey: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`insert into machine_keys ${control.insert({
    public_key: bytesOf(publicKey),
    member_id: memberId,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict (public_key) do nothing`;
});
