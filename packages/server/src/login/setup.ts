import {
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { Clock, Data, Duration, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { Challenges, challengeLasts } from "./challenges.ts";
import { hashOf } from "./links.ts";
import { newSession } from "./sessions.ts";

/** The link is wrong, expired or used, or Lumkin has an owner already. Which isn't said. */
export class LinkNotUsable extends Data.TaggedError("LinkNotUsable") {}

/** The browser's answer isn't a passkey made for this setup. */
export class PasskeyNotVerified extends Data.TaggedError("PasskeyNotVerified") {}

/** What the browser sends back from `navigator.credentials.create`, as `credential.toJSON()`. */
export const RegistrationResponse = Schema.Struct({
  id: Schema.String,
  rawId: Schema.String,
  type: Schema.Literal("public-key"),
  response: Schema.Struct({
    clientDataJSON: Schema.String,
    attestationObject: Schema.String,
    transports: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  clientExtensionResults: Schema.Struct({}),
});

// Lumkin has one person, its owner, so the WebAuthn user never changes.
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

/** What the browser needs to make a passkey for `publicUrl`, if the link's token is usable. */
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

/**
 * Checks the new passkey, then at once saves it, uses up the link and starts a session. Returns the
 * session's token.
 */
export const register = Effect.fn("login.register")(function* (
  publicUrl: URL,
  token: string,
  response: typeof RegistrationResponse.Type,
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
      // Again, so that two answers for one link can't both be saved.
      yield* ensureUsable(token);
      yield* sql`insert into passkeys ${sql.insert({
        credential_id: credential.id,
        public_key: credential.publicKey,
        counter: credential.counter,
        transports: JSON.stringify(credential.transports ?? []),
        created_at: now,
      })}`;
      yield* sql`delete from passkey_links`;

      return yield* newSession();
    }),
  );
});
