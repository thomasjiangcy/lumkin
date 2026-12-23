import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { hashOf } from "#login/links.ts";
import { Control } from "./control.ts";

const linkLasts = Duration.hours(24);

const Shared = Schema.Struct({
  memberId: Id,
  hash: Schema.String,
  name: Schema.NullOr(Schema.String),
});

export const shareFile = Effect.fn("sharedFiles.share")(function* (
  memberId: string,
  { hash, name = null }: { readonly hash: string; readonly name?: string | null },
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* control`delete from shared_files where expires_at <= ${now}`;
  yield* control`insert into shared_files ${control.insert({
    token_hash: hashOf(token),
    member_id: memberId,
    hash,
    name,
    expires_at: now + Duration.toMillis(linkLasts),
    created_at: now,
  })}`;

  return token;
});

export const sharedWith = Effect.fn("sharedFiles.with")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Shared,
    execute: (tokenHash) => control`
      select member_id as memberId, hash, name from shared_files
      where token_hash = ${tokenHash} and expires_at > ${now}
    `,
  });

  return yield* find(hashOf(token));
});
