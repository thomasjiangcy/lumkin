import { createHash, randomBytes } from "node:crypto";

import { Clock, Data, Duration, Effect } from "effect";

import { Control } from "#control/control.ts";
import { ownerMember } from "#control/member-folder.ts";

export const linkLasts = Duration.minutes(15);

export class AlreadySetUp extends Data.TaggedError("AlreadySetUp") {
  override readonly message = "Lumkin already has an owner, so it makes no setup link.";
}

export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

export const newPasskeyLink = Effect.fn("login.newPasskeyLink")(function* (publicUrl: URL) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* control.withTransaction(
    Effect.gen(function* () {
      if ((yield* control`select 1 from passkeys`).length > 0) {
        return yield* new AlreadySetUp();
      }

      yield* control`delete from passkey_links`;
      yield* control`insert into passkey_links ${control.insert({
        token_hash: hashOf(token),
        member_id: yield* ownerMember,
        expires_at: now + Duration.toMillis(linkLasts),
        created_at: now,
      })}`;
    }),
  );

  return new URL(`/setup#${token}`, publicUrl).href;
});
