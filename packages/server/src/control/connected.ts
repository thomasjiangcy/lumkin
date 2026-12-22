import { Clock, Effect } from "effect";

import { Control } from "./control.ts";

export const recordConnected = Effect.fn("connected.record")(function* (
  provider: string,
  externalId: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`insert into connected_accounts ${control.insert({
    provider,
    external_id: externalId,
    member_id: memberId,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict (provider, external_id, member_id) do nothing`;
});

export const forgetConnected = Effect.fn("connected.forget")(function* (
  provider: string,
  externalId: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`
    delete from connected_accounts
    where provider = ${provider} and external_id = ${externalId} and member_id = ${memberId}
  `;
});

export const othersConnected = Effect.fn("connected.othersConnected")(function* (
  provider: string,
  externalId: string,
  memberId: string,
) {
  const control = yield* Control;
  const found = yield* control`
    select 1 from connected_accounts
    where provider = ${provider} and external_id = ${externalId} and member_id <> ${memberId}
    limit 1
  `;

  return found.length > 0;
});
