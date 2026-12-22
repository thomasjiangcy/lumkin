import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { hashOf } from "#login/links.ts";
import { Control } from "./control.ts";

export const pairingLasts = Duration.minutes(10);

const Belongs = Schema.Struct({ memberId: Id });

const memberIn = (found: Option.Option<typeof Belongs.Type>) =>
  Option.map(found, ({ memberId }) => memberId);

export const newPairingLink = Effect.fn("telegram.newPairingLink")(function* (
  memberId: string,
  username: string,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + Duration.toMillis(pairingLasts);

  yield* control`delete from pairing_links where member_id = ${memberId}`.pipe(
    Effect.andThen(
      control`insert into pairing_links ${control.insert({
        token_hash: hashOf(token),
        member_id: memberId,
        expires_at: expiresAt,
        created_at: now,
      })}`,
    ),
    control.withTransaction,
  );

  return { username, link: `https://t.me/${username}?start=${token}`, expiresAt };
});

export const pairingLinkWith = Effect.fn("telegram.pairingLinkWith")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ memberId: Id, expiresAt: Schema.Int }),
    execute: (hash) => control`
      select member_id as memberId, expires_at as expiresAt
      from pairing_links where token_hash = ${hash}
    `,
  });

  return Option.map(yield* find(hashOf(token)), ({ memberId, expiresAt }) => ({
    memberId,
    expired: expiresAt <= now,
  }));
});

export const pairAccount = Effect.fn("telegram.pairAccount")(function* (
  memberId: string,
  account: string,
) {
  const control = yield* Control;

  yield* control`delete from pairing_links where member_id = ${memberId}`.pipe(
    Effect.andThen(
      control`insert into telegram_accounts ${control.insert({
        account,
        member_id: memberId,
        created_at: yield* Clock.currentTimeMillis,
      })} on conflict (account) do nothing`,
    ),
    control.withTransaction,
  );
});

export const unpair = Effect.fn("telegram.unpair")(function* (memberId: string) {
  const control = yield* Control;

  yield* control`delete from telegram_accounts where member_id = ${memberId}`;
});

export const accountOf = Effect.fn("telegram.accountOf")(function* (memberId: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ account: Schema.String, pairedAt: Schema.Int }),
    execute: (id) => control`
      select account, min(created_at) over () as pairedAt from telegram_accounts
      where member_id = ${id} order by created_at desc, account limit 1
    `,
  });

  return yield* find(memberId);
});

export const othersPaired = Effect.fn("telegram.othersPaired")(function* (memberId: string) {
  const control = yield* Control;
  const found = yield* control`
    select 1 from telegram_accounts where member_id <> ${memberId} limit 1
  `;

  return found.length > 0;
});

export const memberWithAccount = Effect.fn("telegram.memberWithAccount")(function* (
  account: string,
) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Belongs,
    execute: (account) =>
      control`select member_id as memberId from telegram_accounts where account = ${account}`,
  });

  return memberIn(yield* find(account));
});

export const giveGroup = Effect.fn("telegram.giveGroup")(function* (
  chat: string,
  memberId: string,
) {
  const control = yield* Control;

  yield* control`insert into telegram_groups ${control.insert({
    chat,
    member_id: memberId,
    created_at: yield* Clock.currentTimeMillis,
  })} on conflict (chat) do update set member_id = excluded.member_id`;
});

export const memberWithGroup = Effect.fn("telegram.memberWithGroup")(function* (chat: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Belongs,
    execute: (chat) => control`
      select member_id as memberId from telegram_groups
      where chat = ${chat} and member_id in (select member_id from telegram_accounts)
    `,
  });

  return memberIn(yield* find(chat));
});

export const hasChat = Effect.fn("telegram.hasChat")(function* (memberId: string, chat: string) {
  const control = yield* Control;
  const found = yield* control`
    select 1 from telegram_accounts where account = ${chat} and member_id = ${memberId}
    union all
    select 1 from telegram_groups where chat = ${chat} and member_id = ${memberId}
  `;

  return found.length > 0;
});
