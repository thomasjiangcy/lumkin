import {
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { Clock, Data, Duration, Effect, Schema } from "effect";
import { SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { RegistrationResponse } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { Challenges, challengeLasts } from "./challenges.ts";
import { deviceFrom } from "./devices.ts";

export class PasskeyNotVerified extends Data.TaggedError("PasskeyNotVerified") {}

const passkeyIds = Effect.fnUntraced(function* (memberId: string) {
  const control = yield* Control;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({ id: Schema.String }),
    execute: (id) => control`select credential_id as id from passkeys where member_id = ${id}`,
  });

  return yield* find(memberId);
});

export const creationOptions = Effect.fn("login.creationOptions")(function* (
  publicUrl: URL,
  memberId: string,
  userName: string,
) {
  const challenge = yield* (yield* Challenges).issue;
  const excludeCredentials = [...(yield* passkeyIds(memberId))];
  const options: PublicKeyCredentialCreationOptionsJSON = yield* Effect.promise(() =>
    generateRegistrationOptions({
      challenge,
      rpName: "Lumkin",
      rpID: publicUrl.hostname,
      userID: new TextEncoder().encode(memberId),
      userName,
      attestationType: "none",
      excludeCredentials,
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      timeout: Duration.toMillis(challengeLasts),
    }),
  );

  return options;
});

export const verifiedPasskey = Effect.fn("login.verifiedPasskey")(function* (
  publicUrl: URL,
  response: typeof RegistrationResponse.Type,
) {
  const challenges = yield* Challenges;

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

  return verification.registrationInfo.credential;
});

export const savePasskey = Effect.fn("login.savePasskey")(function* (
  memberId: string,
  credential: WebAuthnCredential,
  standing: "confirmed" | "unconfirmed",
  userAgent?: string,
) {
  const control = yield* Control;
  const now = yield* Clock.currentTimeMillis;

  yield* control`insert into passkeys ${control.insert({
    credential_id: credential.id,
    member_id: memberId,
    public_key: credential.publicKey,
    counter: credential.counter,
    transports: JSON.stringify(credential.transports ?? []),
    unconfirmed: standing === "unconfirmed" ? 1 : null,
    device: JSON.stringify(deviceFrom(userAgent)),
    last_used_at: now,
    created_at: now,
  })}`;
});
