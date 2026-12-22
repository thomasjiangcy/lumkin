import { randomBytes } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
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

export const newSession = Effect.fn("login.newSession")(function* (memberId: string) {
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

const Session = Schema.Struct({ memberId: Id });

export const memberWith = Effect.fn("login.memberWith")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Session,
    execute: (tokenHash) => control`
      select member_id as memberId from sessions
      where token_hash = ${tokenHash} and expires_at > ${now}
    `,
  });

  return Option.map(yield* find(hashOf(token)), ({ memberId }) => memberId);
});

export const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  return token === undefined ? Option.none() : yield* Effect.orDie(memberWith(token));
});

export const endSession = Effect.fn("login.endSession")(function* (token: string) {
  const control = yield* Control;

  yield* control`delete from sessions where token_hash = ${hashOf(token)}`;
});
