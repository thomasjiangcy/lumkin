import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { Clock, Duration, Effect, Option, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { AuthenticationResponse } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { Challenges, challengeLasts } from "./challenges.ts";
import { PasskeyNotVerified } from "./new-passkeys.ts";

const Passkey = Schema.Struct({
  memberId: Id,
  publicKey: Schema.Uint8Array,
  counter: Schema.Int,
  transports: Schema.fromJsonString(Schema.Array(Schema.String)),
});

const findPasskey = Effect.fnUntraced(function* (credentialId: string) {
  const control = yield* Control;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Passkey,
    execute: (id) => control`
      select member_id as memberId, public_key as publicKey, counter, transports
      from passkeys where credential_id = ${id}
    `,
  });

  return yield* find(credentialId);
});

export const authenticationOptions = Effect.fn("login.authenticationOptions")(function* (
  publicUrl: URL,
) {
  const rpId = publicUrl.hostname;
  const timeout = Duration.toMillis(challengeLasts);
  const issued = yield* (yield* Challenges).issue;
  const { challenge } = yield* Effect.promise(() =>
    generateAuthenticationOptions({
      challenge: issued,
      rpID: rpId,
      userVerification: "required",
      timeout,
    }),
  );

  return { challenge, rpId, timeout, userVerification: "required" as const };
});

export const memberSigningIn = Effect.fn("login.memberSigningIn")(function* (
  publicUrl: URL,
  response: typeof AuthenticationResponse.Type,
) {
  const control = yield* Control;
  const challenges = yield* Challenges;

  const { challenge } = yield* Effect.try({
    try: () => decodeClientDataJSON(response.response.clientDataJSON),
    catch: () => new PasskeyNotVerified(),
  });

  const passkey = yield* findPasskey(response.id).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => new PasskeyNotVerified(), onSome: Effect.succeed }),
    ),
  );
  const { userHandle, ...answer } = response.response;
  const verification = yield* Effect.tryPromise({
    try: () =>
      verifyAuthenticationResponse({
        response: {
          ...response,
          response:
            userHandle === null || userHandle === undefined ? answer : { ...answer, userHandle },
        },
        expectedChallenge: challenge,
        expectedOrigin: publicUrl.origin,
        expectedRPID: publicUrl.hostname,
        credential: {
          id: response.id,
          publicKey: new Uint8Array(passkey.publicKey),
          counter: passkey.counter,
          transports: [...passkey.transports],
        },
        requireUserVerification: true,
      }),
    catch: () => new PasskeyNotVerified(),
  });

  if (!verification.verified || !(yield* challenges.take(challenge))) {
    return yield* new PasskeyNotVerified();
  }

  yield* control`
    update passkeys
    set counter = ${verification.authenticationInfo.newCounter},
      last_used_at = ${yield* Clock.currentTimeMillis}
    where credential_id = ${response.id}
  `;

  return { memberId: passkey.memberId, passkeyId: response.id };
});
