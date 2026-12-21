import {
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { Clock, Data, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { RegistrationResponse } from "@lumkin/api/login.ts";
import { guessTimeZone } from "#settings.ts";
import { Challenges, challengeLasts } from "./challenges.ts";
import { hashOf } from "./links.ts";
import { newSession } from "./sessions.ts";

export class LinkNotUsable extends Data.TaggedError("LinkNotUsable") {}

export class PasskeyNotVerified extends Data.TaggedError("PasskeyNotVerified") {}

export const hasOwner = Effect.fn("login.hasOwner")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return (yield* sql`select 1 from passkeys limit 1`).length > 0;
});

const owner = { id: new TextEncoder().encode("lumkin-owner"), name: "owner" };

const ensureUsable = Effect.fnUntraced(function* (token: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const links = yield* sql`
    select 1 from passkey_links
    where token_hash = ${hashOf(token)} and expires_at > ${now}
      and not exists (select 1 from passkeys)
  `;

  if (links.length === 0) {
    return yield* new LinkNotUsable();
  }
});

export const registrationOptions = Effect.fn("login.registrationOptions")(function* (
  publicUrl: URL,
  token: string,
) {
  yield* ensureUsable(token);

  const options: PublicKeyCredentialCreationOptionsJSON = yield* Effect.promise(() =>
    generateRegistrationOptions({
      rpName: "Lumkin",
      rpID: publicUrl.hostname,
      userID: owner.id,
      userName: owner.name,
      attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      timeout: Duration.toMillis(challengeLasts),
    }),
  );

  yield* (yield* Challenges).keep(options.challenge);

  return options;
});

export const register = Effect.fn("login.register")(function* (
  publicUrl: URL,
  token: string,
  response: typeof RegistrationResponse.Type,
  timeZone: string | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const challenges = yield* Challenges;

  yield* ensureUsable(token);

  const { challenge } = yield* Effect.try({
    try: () => decodeClientDataJSON(response.response.clientDataJSON),
    catch: () => new PasskeyNotVerified(),
  });

  if (!(yield* challenges.take(challenge))) {
    return yield* new PasskeyNotVerified();
  }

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

  if (!verification.verified) {
    return yield* new PasskeyNotVerified();
  }

  const { credential } = verification.registrationInfo;
  const now = yield* Clock.currentTimeMillis;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* ensureUsable(token);
      yield* sql`insert into passkeys ${sql.insert({
        credential_id: credential.id,
        public_key: credential.publicKey,
        counter: credential.counter,
        transports: JSON.stringify(credential.transports ?? []),
        created_at: now,
      })}`;
      yield* sql`delete from passkey_links`;
      if (timeZone !== undefined) {
        yield* guessTimeZone(timeZone);
      }

      return yield* newSession();
    }),
  );
});
