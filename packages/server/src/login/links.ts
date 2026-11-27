import { createHash, randomBytes } from "node:crypto";

import { Clock, Data, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

/** How long a link works for, if it isn't used first. */
export const linkLasts = Duration.minutes(15);

export class AlreadySetUp extends Data.TaggedError("AlreadySetUp") {
  override readonly message = "Lumkin already has an owner, so it makes no setup link.";
}

export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * A new one-time link to register the owner's passkey, replacing any earlier one. The token goes
 * after `#`, which browsers don't send, so it stays out of request logs and traces. Only its hash
 * is kept.
 */
export const newPasskeyLink = Effect.fn("login.newPasskeyLink")(function* (publicUrl: URL) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* sql`select 1 from passkeys`).length > 0) {
        return yield* new AlreadySetUp();
      }

      yield* sql`delete from passkey_links`;
      yield* sql`insert into passkey_links ${sql.insert({
        token_hash: hashOf(token),
        expires_at: now + Duration.toMillis(linkLasts),
        created_at: now,
      })}`;
    }),
  );

  return new URL(`/setup#${token}`, publicUrl).href;
});
