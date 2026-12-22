import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect } from "effect";
import { HttpServerRequest } from "effect/http";

import { SessionCookie } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { hashOf } from "./links.ts";

export const sessionLasts = Duration.days(30);

export const sessionCookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  maxAge: sessionLasts,
} as const;

export const newSession = Effect.fn("login.newSession")(function* (memberId: number) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* control`insert into sessions ${control.insert({
    token_hash: hashOf(token),
    member_id: memberId,
    expires_at: now + Duration.toMillis(sessionLasts),
    created_at: now,
  })}`;

  return token;
});

export const isSession = Effect.fn("login.isSession")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* control`
    select 1 from sessions where token_hash = ${hashOf(token)} and expires_at > ${now}
  `;

  return found.length > 0;
});

export const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  return token !== undefined && (yield* isSession(token).pipe(Effect.orDie));
});

export const endSession = Effect.fn("login.endSession")(function* (token: string) {
  const control = yield* Control;

  yield* control`delete from sessions where token_hash = ${hashOf(token)}`;
});
