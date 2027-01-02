import { createHash, webcrypto } from "node:crypto";

import "reflect-metadata";
import {
  BasicConstraintsExtension,
  Extension,
  type X509Certificate,
  X509CertificateGenerator,
} from "@peculiar/x509";
import { encode } from "cbor2";
import { DateTime } from "effect";

const nonceExtension = "1.2.840.113635.100.8.2";
const madeBy = "O=Apple Inc., ST=California";

const sha256 = (...parts: ReadonlyArray<Uint8Array | string>) =>
  parts.reduce((hash, part) => hash.update(part), createHash("sha256")).digest();

const keyPair = (namedCurve: "P-256" | "P-384") =>
  webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve }, true, ["sign", "verify"]);

const dates = () => ({
  notBefore: DateTime.toDateUtc(DateTime.subtract(DateTime.nowUnsafe(), { days: 1 })),
  notAfter: DateTime.toDateUtc(DateTime.add(DateTime.nowUnsafe(), { days: 1 })),
});

const rootName = `CN=Apple App Attestation Root CA, ${madeBy}`;
const authorityName = `CN=Apple App Attestation CA 1, ${madeBy}`;
const sha384 = { name: "ECDSA", hash: "SHA-384" };

const extensionsOf = (category: number) => {
  const value = new Uint8Array(4);

  new DataView(value.buffer).setUint32(0, category, true);

  return encode(
    new Map<string, unknown>([
      ["apple_bundle_version_01", "1"],
      ["apple_validation_category_01", value],
    ]),
  );
};

export interface Made {
  readonly app: string;
  readonly signed: string;
  readonly environment?: "appattest" | "appattestdevelop";
  readonly category?: number;
}

export const appAttest = async () => {
  const root = await keyPair("P-384");
  const authority = await keyPair("P-384");
  const rootCertificate = await X509CertificateGenerator.createSelfSigned({
    ...dates(),
    name: rootName,
    keys: root,
    signingAlgorithm: sha384,
    extensions: [new BasicConstraintsExtension(true, undefined, true)],
  });
  const authorityCertificate = await X509CertificateGenerator.create({
    ...dates(),
    subject: authorityName,
    issuer: rootName,
    publicKey: authority.publicKey,
    signingKey: root.privateKey,
    signingAlgorithm: sha384,
    extensions: [new BasicConstraintsExtension(true, undefined, true)],
  });
  const bytes = (certificate: X509Certificate) => new Uint8Array(certificate.rawData);

  return {
    root: rootCertificate.toString("pem"),
    prove: async ({ app, signed, environment = "appattest", category = 2 }: Made) => {
      const phone = await keyPair("P-256");
      const point = new Uint8Array(await webcrypto.subtle.exportKey("raw", phone.publicKey));
      const key = sha256(point);
      const publicKey = encode(
        new Map<number, unknown>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, point.slice(1, 33)],
          [-3, point.slice(33)],
        ]),
      );
      const authData = Buffer.concat([
        sha256(app),
        Buffer.from([0x40, 0, 0, 0, 0]),
        Buffer.from(environment.padEnd(16, "\0")),
        Buffer.from([0, key.length]),
        key,
        publicKey,
        extensionsOf(category),
      ]);
      const nonce = sha256(authData, sha256(signed));
      const certificate = await X509CertificateGenerator.create({
        ...dates(),
        subject: `CN=${key.toString("hex")}, OU=AAA Certification, ${madeBy}`,
        issuer: authorityName,
        publicKey: phone.publicKey,
        signingKey: authority.privateKey,
        signingAlgorithm: { name: "ECDSA", hash: "SHA-256" },
        extensions: [
          new Extension(
            nonceExtension,
            false,
            Buffer.concat([Buffer.from([0x30, 0x24, 0xa1, 0x22, 0x04, 0x20]), nonce]),
          ),
        ],
      });

      return {
        key: key.toString("base64"),
        proof: Buffer.from(
          encode({
            fmt: "apple-appattest",
            attStmt: {
              x5c: [bytes(certificate), bytes(authorityCertificate)],
              receipt: new Uint8Array([1]),
            },
            authData: new Uint8Array(authData),
          }),
        ).toString("base64"),
      };
    },
  };
};
