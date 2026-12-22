import { randomBytes, randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { hashOf } from "#login/links.ts";
import { ownerId } from "#people.ts";

export const pairingLasts = Duration.minutes(10);

export const newPairingLink = Effect.fn("telegram.newPairingLink")(function* (username: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + Duration.toMillis(pairingLasts);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`delete from pairing_links`;
      yield* sql`insert into pairing_links ${sql.insert({
        token_hash: hashOf(token),
        expires_at: expiresAt,
        created_at: now,
      })}`;
    }),
  );

  return { username, link: `https://t.me/${username}?start=${token}`, expiresAt };
});

export const pair = Effect.fn("telegram.pair")(function* (
  token: string,
  user: { readonly id: number; readonly name: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ expiresAt: Schema.Int }),
    execute: (hash) =>
      sql`select expires_at as expiresAt from pairing_links where token_hash = ${hash}`,
  });

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const link = yield* find(hashOf(token));

      if (Option.isNone(link)) {
        return "unknown" as const;
      }
      if (link.value.expiresAt <= now) {
        return "expired" as const;
      }
      const owner = yield* ownerId();

      yield* sql`delete from pairing_links where token_hash = ${hashOf(token)}`;
      yield* sql`
        insert into identities (id, person_id, provider, external_id, name, created_at)
        values (${randomUUID()}, ${owner}, 'telegram', ${String(user.id)}, ${user.name}, ${now})
        on conflict (provider, external_id) do update
          set person_id = excluded.person_id, name = excluded.name
      `;

      return "paired" as const;
    }),
  );
});
