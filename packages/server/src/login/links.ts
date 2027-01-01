import { createHash, randomBytes } from "node:crypto";

import { Clock, Data, Duration, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";

export const linkLasts = Duration.minutes(15);

export class AlreadySetUp extends Data.TaggedError("AlreadySetUp") {
  override readonly message =
    "Lumkin already has an owner, so it makes no setup link. To sign in without a passkey you " +
    "have, run lumkin passkey.";
}

export class NotSetUp extends Data.TaggedError("NotSetUp") {
  override readonly message = "Nobody has set this up yet. Run lumkin init first.";
}

export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const newLinkToken = Effect.fnUntraced(function* (memberId: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* control`insert into passkey_links ${control.insert({
    token_hash: hashOf(token),
    member_id: memberId,
    expires_at: now + Duration.toMillis(linkLasts),
    created_at: now,
  })}`;

  return token;
});

export const newPasskeyLink = Effect.fn("login.newPasskeyLink")(function* (publicUrl: URL) {
  const control = yield* Control;
  const token = yield* control.withTransaction(
    Effect.gen(function* () {
      if ((yield* control`select 1 from passkeys`).length > 0) {
        return yield* new AlreadySetUp();
      }

      yield* control`delete from passkey_links`;

      return yield* newLinkToken(yield* operatorId);
    }),
  );

  return new URL(`/setup#${token}`, publicUrl).href;
});

export const addingLinkFor = Effect.fn("login.addingLinkFor")(function* (
  publicUrl: URL,
  memberId: string,
) {
  const control = yield* Control;
  const token = yield* control.withTransaction(
    Effect.gen(function* () {
      if ((yield* control`select 1 from passkeys`).length === 0) {
        return yield* new NotSetUp();
      }

      yield* control`delete from passkey_links where member_id = ${memberId}`;

      return yield* newLinkToken(memberId);
    }),
  );

  return new URL(`/add-device#${token}`, publicUrl).href;
});

const Link = Schema.Struct({ memberId: Id });

export const addingLinkWith = Effect.fn("login.addingLinkWith")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Link,
    execute: (tokenHash) => control`
      select member_id as memberId from passkey_links
      where token_hash = ${tokenHash} and expires_at > ${now}
        and exists (select 1 from passkeys)
    `,
  });

  return yield* find(hashOf(token));
});

export const useAddingLink = Effect.fn("login.useAddingLink")(function* (token: string) {
  const control = yield* Control;
  const link = yield* addingLinkWith(token);

  yield* control`delete from passkey_links where token_hash = ${hashOf(token)}`;

  return link;
});
