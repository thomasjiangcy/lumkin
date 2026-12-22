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
import { guessTimeZone } from "#settings.ts";
import { Challenges, challengeLasts } from "./challenges.ts";
import { hashOf } from "./links.ts";
import { newSession } from "./sessions.ts";

export class LinkNotUsable extends Data.TaggedError("LinkNotUsable") {}

export class PasskeyNotVerified extends Data.TaggedError("PasskeyNotVerified") {}

export const hasOwner = Effect.fn("login.hasOwner")(function* () {
  const control = yield* Control;

  return (yield* control`select 1 from passkeys limit 1`).length > 0;
});

const owner = { id: new TextEncoder().encode("lumkin-owner"), name: "owner" };

const Link = Schema.Struct({ memberId: Id });

const usableLink = Effect.fnUntraced(function* (token: string) {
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
    Effect.flatMap(Option.match({ onNone: () => new LinkNotUsable(), onSome: Effect.succeed })),
  );
});

export const registrationOptions = Effect.fn("login.registrationOptions")(function* (
  publicUrl: URL,
  token: string,
) {
  yield* usableLink(token);

  const challenge = yield* (yield* Challenges).issue;
  const options: PublicKeyCredentialCreationOptionsJSON = yield* Effect.promise(() =>
    generateRegistrationOptions({
      challenge,
      rpName: "Lumkin",
      rpID: publicUrl.hostname,
      userID: owner.id,
      userName: owner.name,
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
  timeZone: string | undefined,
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

  const session = yield* control.withTransaction(
    Effect.gen(function* () {
      const { memberId } = yield* usableLink(token);

      yield* control`insert into passkeys ${control.insert({
        credential_id: credential.id,
        member_id: memberId,
        public_key: credential.publicKey,
        counter: credential.counter,
        transports: JSON.stringify(credential.transports ?? []),
        created_at: now,
      })}`;
      yield* control`delete from passkey_links`;

      return yield* newSession(memberId);
    }),
  );

  if (timeZone !== undefined) {
    yield* guessTimeZone(timeZone);
  }

  return session;
});
