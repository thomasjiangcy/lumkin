import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { RegistrationResponse } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { acceptInvite, inviteWith } from "#control/invites.ts";
import { hashOf } from "./links.ts";
import { creationOptions, savePasskey, verifiedPasskey } from "./new-passkeys.ts";
import { newSession } from "./sessions.ts";

export class LinkNotUsable extends Data.TaggedError("LinkNotUsable") {}

export const hasOwner = Effect.fn("login.hasOwner")(function* () {
  const control = yield* Control;

  return (yield* control`select 1 from passkeys limit 1`).length > 0;
});

const Link = Schema.Struct({ memberId: Id });

const usableLink = Effect.fnUntraced(function* (token: string) {
  const invite = yield* inviteWith(token);

  if (Option.isSome(invite)) {
    return { memberId: invite.value.id, invite };
  }

  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Link,
    execute: (tokenHash) => control`
      select member_id as memberId from passkey_links
      where token_hash = ${tokenHash} and expires_at > ${now}
        and not exists (select 1 from passkeys)
    `,
  });

  return yield* find(hashOf(token)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new LinkNotUsable()),
        onSome: ({ memberId }) => Effect.succeed({ memberId, invite: Option.none() }),
      }),
    ),
  );
});

export const registrationOptions = Effect.fn("login.registrationOptions")(function* (
  publicUrl: URL,
  token: string,
) {
  const { memberId, invite } = yield* usableLink(token);

  return yield* creationOptions(
    publicUrl,
    memberId,
    Option.match(invite, { onNone: () => "owner", onSome: ({ name }) => name }),
  );
});

export const register = Effect.fn("login.register")(function* (
  publicUrl: URL,
  token: string,
  response: typeof RegistrationResponse.Type,
  userAgent?: string,
) {
  const control = yield* Control;

  yield* usableLink(token);

  const passkey = yield* verifiedPasskey(publicUrl, response);

  return yield* control.withTransaction(
    Effect.gen(function* () {
      const { memberId, invite } = yield* usableLink(token);

      if (Option.isSome(invite)) {
        yield* acceptInvite(invite.value);
      } else {
        yield* control`delete from passkey_links`;
      }

      yield* savePasskey(memberId, passkey, "confirmed", userAgent);

      return { memberId, invite, session: yield* newSession(memberId, userAgent, passkey.id) };
    }),
  );
});
