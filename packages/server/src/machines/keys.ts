import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";

const signed = (origin: string, challenge: string) =>
  Buffer.from(`lumkin machine\n${origin}\n${challenge}`);

export const newKey = () =>
  generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();

export const answer = (privateKey: string, origin: string, challenge: string) => {
  const key = createPrivateKey(privateKey);

  return {
    publicKey: createPublicKey(key).export({ format: "jwk" }).x ?? "",
    signature: sign(null, signed(origin, challenge), key).toString("base64url"),
  };
};

export const isAnswer = (
  { publicKey, signature }: ReturnType<typeof answer>,
  origin: string,
  challenge: string,
) => {
  try {
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: publicKey },
      format: "jwk",
    });

    return verify(null, signed(origin, challenge), key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
};
