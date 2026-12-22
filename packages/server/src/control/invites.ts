import { randomBytes, randomUUID } from "node:crypto";

import { Clock, Duration, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { hashOf } from "#login/links.ts";
import { Control } from "./control.ts";

export const inviteLasts = Duration.days(7);

const Invite = Schema.Struct({
  id: Id,
  askId: Id,
  name: Schema.String,
  expiresAt: Schema.Int,
});

export type Invite = typeof Invite.Type;

const columns = "id, ask_id as askId, name, expires_at as expiresAt";

export const makeInvite = Effect.fn("invites.make")(function* (askId: string, name: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + Duration.toMillis(inviteLasts);

  yield* control`delete from invites where ask_id = ${askId} or expires_at <= ${now}`.pipe(
    Effect.andThen(
      control`insert into invites ${control.insert({
        id: randomUUID(),
        ask_id: askId,
        token_hash: hashOf(token),
        name,
        expires_at: expiresAt,
        created_at: now,
      })}`,
    ),
    control.withTransaction,
  );

  return { token, expiresAt };
});

export const inviteWith = Effect.fn("invites.with")(function* (token: string) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Invite,
    execute: (tokenHash) => control`
      select ${control.literal(columns)} from invites
      where token_hash = ${tokenHash} and expires_at > ${now}
    `,
  });

  return yield* find(hashOf(token));
});

export const acceptInvite = Effect.fn("invites.accept")(function* ({ id, name }: Invite) {
  const control = yield* Control;

  yield* control`delete from invites where id = ${id}`;
  yield* control`insert into members ${control.insert({
    id,
    name,
    created_at: yield* Clock.currentTimeMillis,
  })}`;
});
