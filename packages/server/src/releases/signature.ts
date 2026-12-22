import { bundleFromJSON } from "@sigstore/bundle";
import type { TrustedRoot } from "@sigstore/protobuf-specs";
import { getTrustedRoot } from "@sigstore/tuf";
import { toSignedEntity, toTrustMaterial, Verifier } from "@sigstore/verify";
import { Context, Data, Effect, Schema } from "effect";

export class NotSigned extends Data.TaggedError("NotSigned")<{ readonly message: string }> {}

export const TrustedRoots = Context.Reference<(cache: string) => Promise<TrustedRoot>>(
  "lumkin/TrustedRoots",
  { defaultValue: () => (cachePath) => getTrustedRoot({ cachePath }) },
);

const Statement = Schema.fromJsonString(
  Schema.Struct({
    subject: Schema.Array(
      Schema.Struct({ name: Schema.String, digest: Schema.Struct({ sha256: Schema.String }) }),
    ),
  }),
);

export const signedDigest = Effect.fn("releases.signedDigest")(function* (
  signatures: unknown,
  signedBy: string,
  file: string,
  cache: string,
) {
  const roots = yield* TrustedRoots;
  const root = yield* Effect.tryPromise({
    try: () => roots(cache),
    catch: (cause) =>
      new NotSigned({ message: `Couldn't get what Sigstore trusts: ${String(cause)}` }),
  });
  const payload = yield* Effect.try({
    try: () => {
      const bundle = bundleFromJSON(signatures);

      new Verifier(toTrustMaterial(root)).verify(toSignedEntity(bundle), {
        subjectAlternativeName: signedBy,
        extensions: { issuer: "https://token.actions.githubusercontent.com" },
      });

      return bundle.content.$case === "dsseEnvelope"
        ? bundle.content.dsseEnvelope.payload.toString("utf8")
        : "";
    },
    catch: (cause) => new NotSigned({ message: `The signature is wrong: ${String(cause)}` }),
  });
  const { subject } = yield* Schema.decodeEffect(Statement)(payload).pipe(
    Effect.mapError(() => new NotSigned({ message: "The signature doesn't list any files." })),
  );
  const signed = subject.find(({ name }) => name === file);

  if (signed === undefined) {
    return yield* new NotSigned({ message: `The signature doesn't cover ${file}.` });
  }

  return signed.digest.sha256;
});
