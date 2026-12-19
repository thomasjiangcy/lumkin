import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { SessionCookie } from "@lumkin/api/login.ts";
import { hashOf } from "./links.ts";

export const sessionLasts = Duration.days(30);

export const sessionCookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  maxAge: sessionLasts,
} as const;

export const newSession = Effect.fn("login.newSession")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* sql`insert into sessions ${sql.insert({
    token_hash: hashOf(token),
    expires_at: now + Duration.toMillis(sessionLasts),
    created_at: now,
  })}`;

  return token;
});

export const isSession = Effect.fn("login.isSession")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* sql`
    select 1 from sessions where token_hash = ${hashOf(token)} and expires_at > ${now}
  `;

  return found.length > 0;
});

export const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  return token !== undefined && (yield* isSession(token).pipe(Effect.orDie));
});

export const endSession = Effect.fn("login.endSession")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from sessions where token_hash = ${hashOf(token)}`;
});
