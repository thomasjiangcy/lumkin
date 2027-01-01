import { Data, Effect } from "effect";
import { Base64Url } from "effect/encoding";

import type { AuthenticationResponse, RegistrationResponse } from "@lumkin/api/login.ts";

export class NoPasskeyUsed extends Data.TaggedError("NoPasskeyUsed") {}

export class HasPasskey extends Data.TaggedError("HasPasskey") {}

const isPasskey = (credential: Credential | null): credential is PublicKeyCredential =>
  credential?.type === "public-key";

const isSigned = (response: AuthenticatorResponse): response is AuthenticatorAssertionResponse =>
  "signature" in response;

const isNew = (response: AuthenticatorResponse): response is AuthenticatorAttestationResponse =>
  "attestationObject" in response;

const text = (bytes: ArrayBuffer) => Base64Url.encode(new Uint8Array(bytes));

const ask = <A>(
  open: () => Promise<Credential | null>,
  read: (passkey: PublicKeyCredential) => A | undefined,
) =>
  Effect.tryPromise({
    try: async () => {
      const credential = await open();

      return isPasskey(credential) ? read(credential) : undefined;
    },
    catch: (error) =>
      error instanceof DOMException && error.name === "InvalidStateError"
        ? new HasPasskey()
        : new NoPasskeyUsed(),
  }).pipe(
    Effect.flatMap((reply) => (reply === undefined ? new NoPasskeyUsed() : Effect.succeed(reply))),
  );

export const askToSign = (publicKey: PublicKeyCredentialRequestOptions) =>
  ask(
    () => navigator.credentials.get({ publicKey }),
    ({ id, rawId, response }): typeof AuthenticationResponse.Type | undefined =>
      isSigned(response)
        ? {
            id,
            rawId: text(rawId),
            type: "public-key",
            response: {
              clientDataJSON: text(response.clientDataJSON),
              authenticatorData: text(response.authenticatorData),
              signature: text(response.signature),
              userHandle: response.userHandle ? text(response.userHandle) : null,
            },
            clientExtensionResults: {},
          }
        : undefined,
  );

export const askForNew = (publicKey: PublicKeyCredentialCreationOptions) =>
  ask(
    () => navigator.credentials.create({ publicKey }),
    ({ id, rawId, response }): typeof RegistrationResponse.Type | undefined =>
      isNew(response)
        ? {
            id,
            rawId: text(rawId),
            type: "public-key",
            response: {
              clientDataJSON: text(response.clientDataJSON),
              attestationObject: text(response.attestationObject),
              ...("getTransports" in response ? { transports: response.getTransports() } : {}),
            },
            clientExtensionResults: {},
          }
        : undefined,
  );
