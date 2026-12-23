import {
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { Clock, Data, Duration, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { RegistrationResponse } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { acceptInvite, inviteWith } from "#control/invites.ts";
import { Challenges, challengeLasts } from "./challenges.ts";
import { hashOf } from "./links.ts";
import { newSession } from "./sessions.ts";

export class LinkNotUsable extends Data.TaggedError("LinkNotUsable") {}

export class PasskeyNotVerified extends Data.TaggedError("PasskeyNotVerified") {}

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

  const challenge = yield* (yield* Challenges).issue;
  const options: PublicKeyCredentialCreationOptionsJSON = yield* Effect.promise(() =>
    generateRegistrationOptions({
      challenge,
      rpName: "Lumkin",
      rpID: publicUrl.hostname,
      userID: new TextEncoder().encode(memberId),
      userName: Option.match(invite, { onNone: () => "owner", onSome: ({ name }) => name }),
      attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      timeout: Duration.toMillis(challengeLasts),
    }),
  );

  return options;
});

export const register = Effect.fn("login.register")(function* (
  publicUrl: URL,
  token: string,
  response: typeof RegistrationResponse.Type,
  userAgent?: string,
) {
  const control = yield* Control;
  const challenges = yield* Challenges;

  yield* usableLink(token);

  const { challenge } = yield* Effect.try({
    try: () => decodeClientDataJSON(response.response.clientDataJSON),
    catch: () => new PasskeyNotVerified(),
  });

  const verification = yield* Effect.tryPromise({
    try: () =>
      verifyRegistrationResponse({
        response: {
          ...response,
          response: {
            ...response.response,
            transports: [...(response.response.transports ?? [])],
          },
        },
        expectedChallenge: challenge,
        expectedOrigin: publicUrl.origin,
        expectedRPID: publicUrl.hostname,
        requireUserVerification: true,
      }),
    catch: () => new PasskeyNotVerified(),
  });

  if (!verification.verified || !(yield* challenges.take(challenge))) {
    return yield* new PasskeyNotVerified();
  }

  const { credential } = verification.registrationInfo;
  const now = yield* Clock.currentTimeMillis;

  return yield* control.withTransaction(
    Effect.gen(function* () {
      const { memberId, invite } = yield* usableLink(token);

      if (Option.isSome(invite)) {
        yield* acceptInvite(invite.value);
      } else {
        yield* control`delete from passkey_links`;
      }

      yield* control`insert into passkeys ${control.insert({
        credential_id: credential.id,
        member_id: memberId,
        public_key: credential.publicKey,
        counter: credential.counter,
        transports: JSON.stringify(credential.transports ?? []),
        created_at: now,
      })}`;

      return { memberId, invite, session: yield* newSession(memberId, userAgent) };
    }),
  );
});
