import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

import { isoBase64URL, isoCBOR, isoUint8Array } from "@simplewebauthn/server/helpers";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();

const answering = (type: "webauthn.create" | "webauthn.get", challenge: string, origin: string) =>
  JSON.stringify({ type, challenge, origin });

export const newPasskey = (origin = "http://localhost") => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x = "", y = "" } = publicKey.export({ format: "jwk" });
  const id = randomBytes(16);
  const about = {
    id: isoBase64URL.fromBuffer(id),
    rawId: isoBase64URL.fromBuffer(id),
    type: "public-key",
    clientExtensionResults: {},
  };

  return {
    id: about.id,
    register: (challenge: string) => {
      const key = isoCBOR.encode(
        new Map<number, number | Uint8Array>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, isoBase64URL.toBuffer(x)],
          [-3, isoBase64URL.toBuffer(y)],
        ]),
      );
      const authData = isoUint8Array.concat([
        sha256("localhost"),
        Uint8Array.of(0x45, 0, 0, 0, 0),
        new Uint8Array(16),
        Uint8Array.of(0, id.length),
        id,
        key,
      ]);
      const attestationObject = isoCBOR.encode(
        new Map<string, string | Map<string, string> | Uint8Array>([
          ["fmt", "none"],
          ["attStmt", new Map<string, string>()],
          ["authData", authData],
        ]),
      );

      return {
        ...about,
        response: {
          clientDataJSON: isoBase64URL.fromUTF8String(
            answering("webauthn.create", challenge, origin),
          ),
          attestationObject: isoBase64URL.fromBuffer(attestationObject),
        },
      };
    },
    signIn: (challenge: string) => {
      const clientData = answering("webauthn.get", challenge, origin);
      const authenticatorData = isoUint8Array.concat([
        sha256("localhost"),
        Uint8Array.of(0x05, 0, 0, 0, 0),
      ]);
      const signature = sign(
        "sha256",
        isoUint8Array.concat([authenticatorData, sha256(clientData)]),
        privateKey,
      );

      return {
        ...about,
        response: {
          clientDataJSON: isoBase64URL.fromUTF8String(clientData),
          authenticatorData: isoBase64URL.fromBuffer(authenticatorData),
          signature: isoBase64URL.fromBuffer(new Uint8Array(signature)),
        },
      };
    },
  };
};
