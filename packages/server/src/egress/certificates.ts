import "reflect-metadata";
import { KeyObject } from "node:crypto";
import { createSecureContext, type SecureContext } from "node:tls";

import {
  AuthorityKeyIdentifierExtension,
  BasicConstraintsExtension,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  SubjectAlternativeNameExtension,
  SubjectKeyIdentifierExtension,
  X509CertificateGenerator,
} from "@peculiar/x509";
import { DateTime } from "effect";

const signingAlgorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };

const newKeys = () => crypto.subtle.generateKey(signingAlgorithm, true, ["sign", "verify"]);

export const makeAuthority = async (now: DateTime.DateTime) => {
  const lasting = {
    notBefore: DateTime.toDateUtc(DateTime.subtract(now, { days: 1 })),
    notAfter: DateTime.toDateUtc(DateTime.add(now, { years: 10 })),
  };
  const [authority, server] = await Promise.all([newKeys(), newKeys()]);
  const own = await X509CertificateGenerator.createSelfSigned({
    name: "CN=Lumkin",
    keys: authority,
    signingAlgorithm,
    ...lasting,
    extensions: [
      new BasicConstraintsExtension(true, 0, true),
      new KeyUsagesExtension(KeyUsageFlags.keyCertSign, true),
      await SubjectKeyIdentifierExtension.create(authority.publicKey),
    ],
  });
  const key = KeyObject.from(server.privateKey).export({ type: "pkcs8", format: "pem" });
  const made = new Map<string, Promise<SecureContext>>();

  const make = async (host: string) => {
    const certificate = await X509CertificateGenerator.create({
      subject: `CN=${host}`,
      issuer: own.subject,
      publicKey: server.publicKey,
      signingKey: authority.privateKey,
      signingAlgorithm,
      ...lasting,
      extensions: [
        new BasicConstraintsExtension(false, undefined, true),
        new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
        new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth]),
        new SubjectAlternativeNameExtension([{ type: "dns", value: host }]),
        await SubjectKeyIdentifierExtension.create(server.publicKey),
        await AuthorityKeyIdentifierExtension.create(authority.publicKey),
      ],
    });

    return createSecureContext({ key, cert: certificate.toString("pem") });
  };

  return {
    certificate: `${own.toString("pem")}\n`,
    contextFor: (host: string) => {
      const context = made.get(host) ?? make(host);

      made.set(host, context);

      return context;
    },
  };
};
