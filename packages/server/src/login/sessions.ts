import { randomBytes, randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Option, Schema } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Device, SessionCookie, SignIn } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { deviceFrom } from "./devices.ts";
import { hashOf } from "./links.ts";

export const sessionLasts = Duration.days(30);

const renewedEvery = Duration.hours(1);

export const sessionCookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  maxAge: sessionLasts,
} as const;

export const newSession = Effect.fn("login.newSession")(function* (
  memberId: string,
  userAgent?: string,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* control`insert into sessions ${control.insert({
    id: randomUUID(),
    token_hash: hashOf(token),
    member_id: memberId,
    device: JSON.stringify(deviceFrom(userAgent)),
    last_used_at: now,
    expires_at: now + Duration.toMillis(sessionLasts),
    created_at: now,
  })}`;

  return token;
});

const Session = Schema.Struct({ memberId: Id, lastUsedAt: Schema.Int });

const sessionWith = Effect.fnUntraced(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Session,
    execute: (tokenHash) => control`
      select member_id as memberId, last_used_at as lastUsedAt from sessions
      where token_hash = ${tokenHash} and expires_at > ${now}
    `,
  });

  return yield* find(hashOf(token));
});

export const memberWith = Effect.fn("login.memberWith")(function* (token: string) {
  return Option.map(yield* sessionWith(token), ({ memberId }) => memberId);
});

const renew = Effect.fn("login.renew")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control`
    update sessions
    set last_used_at = ${now}, expires_at = ${now + Duration.toMillis(sessionLasts)}
    where token_hash = ${hashOf(token)}
  `;
  yield* HttpApiBuilder.securitySetCookie(SessionCookie, token, sessionCookieOptions);
});

export const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  if (token === undefined) {
    return Option.none();
  }
  const session = yield* sessionWith(token);
  const now = yield* Clock.currentTimeMillis;

  if (Option.isSome(session) && now - session.value.lastUsedAt >= Duration.toMillis(renewedEvery)) {
    yield* renew(token);
  }
  return Option.map(session, ({ memberId }) => memberId);
}).pipe(Effect.orDie);

export const signInsOf = Effect.fn("login.signInsOf")(function* (memberId: string, token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      ...SignIn.fields,
      device: Schema.fromJsonString(Device),
      here: Schema.BooleanFromBit,
    }),
    execute: (id) => control`
      select id, device, last_used_at as lastUsedAt, token_hash = ${hashOf(token)} as here
      from sessions where member_id = ${id} and expires_at > ${now}
      order by here desc, last_used_at desc, created_at desc
    `,
  });

  return yield* find(memberId);
});

const Ended = Schema.Struct({ tokenHash: Schema.String });

export const endSignIn = Effect.fn("login.endSignIn")(function* (memberId: string, id: string) {
  const control = yield* Control;
  const end = SqlSchema.findOneOption({
    Request: Id,
    Result: Ended,
    execute: (id) => control`
      delete from sessions where id = ${id} and member_id = ${memberId}
      returning token_hash as tokenHash
    `,
  });

  return Option.map(yield* end(id), ({ tokenHash }) => tokenHash);
});

export const endOtherSignIns = Effect.fn("login.endOtherSignIns")(function* (
  memberId: string,
  token: string,
) {
  const control = yield* Control;
  const end = SqlSchema.findAll({
    Request: Id,
    Result: Ended,
    execute: (id) => control`
      delete from sessions where member_id = ${id} and token_hash <> ${hashOf(token)}
      returning token_hash as tokenHash
    `,
  });

  return (yield* end(memberId)).map(({ tokenHash }) => tokenHash);
});

export const endSession = Effect.fn("login.endSession")(function* (token: string) {
  const control = yield* Control;

  yield* control`delete from sessions where token_hash = ${hashOf(token)}`;
});
