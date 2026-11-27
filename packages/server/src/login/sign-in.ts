import {
  generateAuthenticationOptions,
  type PublicKeyCredentialRequestOptionsJSON,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { decodeClientDataJSON } from "@simplewebauthn/server/helpers";
import { Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Challenges, challengeLasts } from "./challenges.ts";
import { newSession } from "./sessions.ts";
import { PasskeyNotVerified } from "./setup.ts";

/** What the browser sends back from `navigator.credentials.get`, as `credential.toJSON()`. */
export const AuthenticationResponse = Schema.Struct({
  id: Schema.String,
  rawId: Schema.String,
  type: Schema.Literal("public-key"),
  response: Schema.Struct({
    clientDataJSON: Schema.String,
    authenticatorData: Schema.String,
    signature: Schema.String,
    userHandle: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  clientExtensionResults: Schema.Struct({}),
});

const Passkey = Schema.Struct({
  publicKey: Schema.Uint8Array,
  counter: Schema.Int,
  transports: Schema.fromJsonString(Schema.Array(Schema.String)),
});

const findPasskey = Effect.fnUntraced(function* (credentialId: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Passkey,
    execute: (id) => sql`
      select public_key as publicKey, counter, transports from passkeys where credential_id = ${id}
    `,
  });

  return yield* find(credentialId);
});

/** What the browser needs to sign in with any of the owner's passkeys for `publicUrl`. */
export const authenticationOptions = Effect.fn("login.authenticationOptions")(function* (
  publicUrl: URL,
) {
  const { challenge, rpId, timeout, userVerification }: PublicKeyCredentialRequestOptionsJSON =
    yield* Effect.promise(() =>
      generateAuthenticationOptions({
        rpID: publicUrl.hostname,
        userVerification: "required",
        timeout: Duration.toMillis(challengeLasts),
      }),
    );

  yield* (yield* Challenges).keep(challenge);

  // Only what's set, since the rest is `undefined`, which JSON can't carry. No `allowCredentials`
  // lets the browser offer any passkey Lumkin's owner has.
  return { challenge, rpId, timeout, userVerification };
});

/** Checks the passkey's answer, and starts a session. Returns the session's token. */
export const signIn = Effect.fn("login.signIn")(function* (
  publicUrl: URL,
  response: typeof AuthenticationResponse.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const challenges = yield* Challenges;

  const { challenge } = yield* Effect.try({
    try: () => decodeClientDataJSON(response.response.clientDataJSON),
    catch: () => new PasskeyNotVerified(),
  });

  if (!(yield* challenges.take(challenge))) {
    return yield* new PasskeyNotVerified();
  }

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

  if (!verification.verified) {
    return yield* new PasskeyNotVerified();
  }

  return yield* sql.withTransaction(
    Effect.andThen(
      sql`update passkeys set counter = ${verification.authenticationInfo.newCounter}
        where credential_id = ${response.id}`,
      newSession(),
    ),
  );
});
