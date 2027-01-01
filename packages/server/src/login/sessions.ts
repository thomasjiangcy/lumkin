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
  passkeyId?: string,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");

  yield* control`insert into sessions ${control.insert({
    id: randomUUID(),
    token_hash: hashOf(token),
    member_id: memberId,
    device: JSON.stringify(deviceFrom(userAgent)),
    passkey_id: passkeyId ?? null,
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
      unconfirmed: Schema.BooleanFromBit,
    }),
    execute: (id) => control`
      with
        working as (select * from sessions where member_id = ${id} and expires_at > ${now}),
        questions as (select session_id as id from new_sign_ins where answer is null),
        viewer as (select id, seq from working where token_hash = ${hashOf(token)}),
        trusted as (
          select seq from viewer
          where id not in (select id from questions) or seq = (select min(seq) from working)
        )
      select id, device, created_at as signedInAt, last_used_at as lastUsedAt,
        id in (select id from viewer) as here,
        id in (select id from questions)
          and exists (select 1 from trusted where trusted.seq < working.seq) as unconfirmed
      from working
      order by here desc, last_used_at desc, seq desc
    `,
  });

  return yield* find(memberId);
});

const Ended = Schema.Struct({
  id: Id,
  tokenHash: Schema.String,
  passkeyId: Schema.NullOr(Schema.String),
});

const ending = Effect.fnUntraced(function* <E, R>(
  end: Effect.Effect<ReadonlyArray<typeof Ended.Type>, E, R>,
) {
  const control = yield* Control;

  return yield* control.withTransaction(
    Effect.gen(function* () {
      const ended = yield* end;

      yield* control`
        update new_sign_ins set answer = 'ended'
        where answer is null and ${control.in(
          "session_id",
          ended.map(({ id }) => id),
        )}
      `;
      yield* control`
        delete from push_devices where ${control.in(
          "session_id",
          ended.map(({ id }) => id),
        )}
      `;
      return ended;
    }),
  );
});

const endingFromElsewhere = Effect.fnUntraced(function* <E, R>(
  end: Effect.Effect<ReadonlyArray<typeof Ended.Type>, E, R>,
) {
  const control = yield* Control;

  return yield* control.withTransaction(
    Effect.gen(function* () {
      const ended = yield* ending(end);

      yield* control`
        delete from passkeys where unconfirmed = 1 and ${control.in(
          "credential_id",
          ended.flatMap(({ passkeyId }) => (passkeyId === null ? [] : [passkeyId])),
        )}
      `;
      return ended.map(({ tokenHash }) => tokenHash);
    }),
  );
});

export const endSignIn = Effect.fn("login.endSignIn")(function* (memberId: string, id: string) {
  const control = yield* Control;
  const end = SqlSchema.findAll({
    Request: Id,
    Result: Ended,
    execute: (id) => control`
      delete from sessions where id = ${id} and member_id = ${memberId}
      returning id, token_hash as tokenHash, passkey_id as passkeyId
    `,
  });

  return Option.fromUndefinedOr((yield* endingFromElsewhere(end(id)))[0]);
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
      returning id, token_hash as tokenHash, passkey_id as passkeyId
    `,
  });

  return yield* endingFromElsewhere(end(memberId));
});

export const endSignInsWith = Effect.fn("login.endSignInsWith")(function* (
  memberId: string,
  passkeyId: string,
) {
  const control = yield* Control;
  const end = SqlSchema.findAll({
    Request: Id,
    Result: Ended,
    execute: (id) => control`
      delete from sessions where member_id = ${id} and passkey_id = ${passkeyId}
      returning id, token_hash as tokenHash, passkey_id as passkeyId
    `,
  });

  return yield* ending(end(memberId));
});

export const endSession = Effect.fn("login.endSession")(function* (token: string) {
  const control = yield* Control;
  const end = SqlSchema.findAll({
    Request: Schema.String,
    Result: Ended,
    execute: (tokenHash) => control`
      delete from sessions where token_hash = ${tokenHash}
      returning id, token_hash as tokenHash, passkey_id as passkeyId
    `,
  });

  yield* ending(end(hashOf(token)));
});
