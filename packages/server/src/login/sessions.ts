import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect } from "effect";
import { HttpApiSecurity } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { hashOf } from "./links.ts";

/** How long a browser stays signed in. */
export const sessionLasts = Duration.days(30);

/**
 * The cookie a session's token is kept in. `__Host-` makes browsers only take it over HTTPS (or
 * localhost), for the whole site, and from this host alone.
 */
export const SessionCookie = HttpApiSecurity.apiKey({ key: "__Host-lumkin_session", in: "cookie" });

/** How the cookie is set. Only Lumkin's own pages send it, not other sites' requests to it. */
export const sessionCookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  maxAge: sessionLasts,
} as const;

/** A new session's token, of which only the hash is kept. */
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

/** Whether `token` is a session's, which hasn't expired or ended. */
export const isSession = Effect.fn("login.isSession")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* sql`
    select 1 from sessions where token_hash = ${hashOf(token)} and expires_at > ${now}
  `;

  return found.length > 0;
});

export const endSession = Effect.fn("login.endSession")(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from sessions where token_hash = ${hashOf(token)}`;
});
