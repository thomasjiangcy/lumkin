import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { hashOf } from "#login/links.ts";
import { Control } from "./control.ts";

const pairingLasts = Duration.minutes(10);

const External = Schema.Struct({ provider: Schema.String, externalId: Schema.String });
const Owner = Schema.Struct({ memberId: Id });

const idOf = (found: Option.Option<typeof Owner.Type>) =>
  Option.map(found, ({ memberId }) => memberId);

export const newPairingToken = Effect.fn("linked.newPairingToken")(function* (
  provider: string,
  memberId: string,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + Duration.toMillis(pairingLasts);

  yield* control`
    delete from pairing_links where provider = ${provider} and member_id = ${memberId}
  `.pipe(
    Effect.andThen(
      control`insert into pairing_links ${control.insert({
        token_hash: hashOf(token),
        provider,
        member_id: memberId,
        expires_at: expiresAt,
        created_at: now,
      })}`,
    ),
    control.withTransaction,
  );

  return { token, expiresAt };
});

export const pairingWith = Effect.fn("linked.pairingWith")(function* (
  provider: string,
  token: string,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ memberId: Id, expiresAt: Schema.Int }),
    execute: (hash) => control`
      select member_id as memberId, expires_at as expiresAt
      from pairing_links where token_hash = ${hash} and provider = ${provider}
    `,
  });

  return Option.map(yield* find(hashOf(token)), ({ memberId, expiresAt }) => ({
    memberId,
    expired: expiresAt <= now,
  }));
});

export const linkAccount = Effect.fn("linked.linkAccount")(function* (
  provider: string,
  externalId: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`
    delete from pairing_links where provider = ${provider} and member_id = ${memberId}
  `.pipe(
    Effect.andThen(
      control`insert into linked_accounts ${control.insert({
        provider,
        external_id: externalId,
        member_id: memberId,
        created_at: yield* Clock.currentTimeMillis,
      })} on conflict (provider, external_id) do nothing`,
    ),
    control.withTransaction,
  );
});

export const unlinkMember = Effect.fn("linked.unlinkMember")(function* (
  provider: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`
    delete from linked_accounts where provider = ${provider} and member_id = ${memberId}
  `;
});

export const unlinkEveryone = Effect.fn("linked.unlinkEveryone")(function* (provider: string) {
  const control = yield* Control;

  yield* control`delete from linked_accounts where provider = ${provider}`;
});

export const accountOf = Effect.fn("linked.accountOf")(function* (
  provider: string,
  memberId: string,
) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ account: Schema.String, pairedAt: Schema.Int }),
    execute: (id) => control`
      select external_id as account, min(created_at) over () as pairedAt from linked_accounts
      where provider = ${provider} and member_id = ${id}
      order by created_at desc, external_id limit 1
    `,
  });

  return yield* find(memberId);
});

export const accountsOf = Effect.fn("linked.accountsOf")(function* (memberId: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: External,
    execute: (id) => control`
      select provider, external_id as externalId from linked_accounts where member_id = ${id}
    `,
  });

  return yield* find(memberId);
});

export const othersLinked = Effect.fn("linked.othersLinked")(function* (
  provider: string,
  memberId: string,
) {
  const control = yield* Control;
  const found = yield* control`
    select 1 from linked_accounts where provider = ${provider} and member_id <> ${memberId} limit 1
  `;

  return found.length > 0;
});

export const accountOwner = Effect.fn("linked.accountOwner")(function* (
  provider: string,
  externalId: string,
) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: External,
    Result: Owner,
    execute: ({ provider, externalId }) => control`
      select member_id as memberId from linked_accounts
      where provider = ${provider} and external_id = ${externalId}
    `,
  });

  return idOf(yield* find({ provider, externalId }));
});

export const giveGroup = Effect.fn("linked.giveGroup")(function* (
  provider: string,
  externalId: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`insert into linked_groups ${control.insert({
    provider,
    external_id: externalId,
    member_id: memberId,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict (provider, external_id) do update set member_id = excluded.member_id`;
});

export const moveNooks = Effect.fn("linked.moveNooks")(function* (
  provider: string,
  from: string,
  to: string,
) {
  const control = yield* Control;

  yield* control`
    update or replace nook_groups set external_id = ${to}
    where provider = ${provider} and external_id = ${from}
  `;
});

export const groupOwner = Effect.fn("linked.groupOwner")(function* (
  provider: string,
  externalId: string,
) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: External,
    Result: Owner,
    execute: ({ provider, externalId }) => control`
      select member_id as memberId from linked_groups
      where provider = ${provider} and external_id = ${externalId}
        and member_id in (select member_id from linked_accounts where provider = ${provider})
    `,
  });

  return idOf(yield* find({ provider, externalId }));
});
