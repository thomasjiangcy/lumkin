import { Clock, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Device } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { Updates } from "#updates.ts";
import { hashOf } from "./links.ts";
import { newSession } from "./sessions.ts";

export const newUnconfirmedSession = Effect.fn("login.newUnconfirmedSession")(function* (
  memberId: string,
  userAgent?: string,
  passkeyId?: string,
) {
  const control = yield* Control;

  return yield* control.withTransaction(
    Effect.tap(
      newSession(memberId, userAgent, passkeyId),
      (token) => control`
        insert into new_sign_ins (session_id, member_id, device, created_at)
        select id, member_id, device, created_at from sessions where token_hash = ${hashOf(token)}
      `,
    ),
  );
});

export const confirmSignIn = Effect.fn("login.confirmSignIn")(function* (
  memberId: string,
  id: string,
) {
  const control = yield* Control;

  yield* control.withTransaction(
    Effect.andThen(
      control`
        update new_sign_ins set answer = 'confirmed'
        where session_id = ${id} and member_id = ${memberId} and answer is null
      `,
      control`
        update passkeys set unconfirmed = null where credential_id = (
          select passkey_id from sessions where id = ${id} and member_id = ${memberId}
        )
      `,
    ),
  );
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "sign-ins-changed" }));
});

export const openQuestions = Effect.fn("login.openQuestions")(function* (
  memberId: string,
  provider: string,
  since: number,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      id: Id,
      device: Schema.fromJsonString(Device),
      messageId: Schema.NullOr(Schema.String),
    }),
    execute: (id) => control`
      select new_sign_ins.session_id as id, new_sign_ins.device,
        external_message_id as messageId
      from new_sign_ins
      join sessions on sessions.id = new_sign_ins.session_id
      where new_sign_ins.member_id = ${id} and answer is null
        and (external_message_id is null or provider = ${provider})
        and new_sign_ins.created_at >= ${since} and expires_at > ${now}
      order by sessions.seq
    `,
  });

  return yield* find(memberId);
});

export const unnotifiedQuestions = Effect.fn("login.unnotifiedQuestions")(function* (
  memberId: string,
  since: number,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      id: Id,
      device: Schema.fromJsonString(Device),
      createdAt: Schema.Int,
    }),
    execute: (id) => control`
      select new_sign_ins.session_id as id, new_sign_ins.device,
        new_sign_ins.created_at as createdAt
      from new_sign_ins join sessions on sessions.id = new_sign_ins.session_id
      where new_sign_ins.member_id = ${id} and answer is null and notified_at is null
        and new_sign_ins.created_at >= ${since} and expires_at > ${now}
      order by sessions.seq
    `,
  });

  return yield* find(memberId);
});

export const recordNotified = Effect.fn("login.recordNotified")(function* (id: string) {
  const control = yield* Control;

  yield* control`
    update new_sign_ins set notified_at = ${yield* Clock.currentTimeMillis} where session_id = ${id}
  `;
});

export const recordQuestion = Effect.fn("login.recordQuestion")(function* (
  id: string,
  provider: string,
  externalId: string,
  messageId: string,
) {
  const control = yield* Control;

  yield* control`
    update new_sign_ins
    set provider = ${provider}, external_id = ${externalId}, external_message_id = ${messageId}
    where session_id = ${id}
  `;
});

export const questionSent = Effect.fn("login.questionSent")(function* (
  id: string,
  provider: string,
) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ messageId: Schema.String }),
    execute: (id) => control`
      select external_message_id as messageId from new_sign_ins
      where session_id = ${id} and provider = ${provider} and external_message_id is not null
    `,
  });

  return Option.map(yield* find(id), ({ messageId }) => messageId);
});

export const answeredQuestions = Effect.fn("login.answeredQuestions")(function* (
  memberId: string,
  provider: string,
  since: number,
) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      id: Id,
      device: Schema.fromJsonString(Device),
      answer: Schema.Literals(["confirmed", "ended"]),
      externalId: Schema.String,
      messageId: Schema.String,
    }),
    execute: (id) => control`
      select session_id as id, device, answer,
        external_id as externalId, external_message_id as messageId
      from new_sign_ins
      where member_id = ${id} and answer is not null and created_at >= ${since}
        and provider = ${provider} and closed_at is null
      order by created_at
    `,
  });

  return yield* find(memberId);
});

export const recordClosed = Effect.fn("login.recordClosed")(function* (id: string) {
  const control = yield* Control;

  yield* control`
    update new_sign_ins set closed_at = ${yield* Clock.currentTimeMillis} where session_id = ${id}
  `;
});
