import { verifyAttestation } from "node-app-attest";

import type { RelayRegistration } from "@lumkin/api/relay.ts";
import type { Env } from "./env.ts";

const testFlight = 2;
const appStore = 4;

export const isGenuine = (
  { APPLE_APP, APPLE_TEAM }: Env,
  { token, challenge, key, proof }: typeof RelayRegistration.Type,
) => {
  try {
    verifyAttestation({
      attestation: Buffer.from(proof, "base64"),
      challenge: `${challenge} ${token}`,
      keyId: key,
      bundleIdentifier: APPLE_APP,
      teamIdentifier: APPLE_TEAM,
      authenticatorExtensions: { allowedValidationCategories: [testFlight, appStore] },
    });

    return true;
  } catch {
    return false;
  }
};
