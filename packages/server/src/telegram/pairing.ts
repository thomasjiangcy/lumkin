import { randomBytes } from "node:crypto";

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

export const isOwner = Effect.fn("telegram.isOwner")(function* (userId: number) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from identities join people on people.id = identities.person_id
    where people.owner = 1 and identities.provider = 'telegram'
      and identities.external_id = ${String(userId)}
  `;

  return found.length > 0;
});

export const ownerPaired = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql`
    select 1 from identities join people on people.id = identities.person_id
    where people.owner = 1 and identities.provider = 'telegram'
  `;

  return found.length > 0;
}).pipe(Effect.withSpan("telegram.ownerPaired"));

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
        insert into identities (person_id, provider, external_id, name, created_at)
        values (${owner}, 'telegram', ${String(user.id)}, ${user.name}, ${now})
        on conflict (provider, external_id) do update
          set person_id = excluded.person_id, name = excluded.name
      `;

      return "paired" as const;
    }),
  );
});
