import { Schema } from "effect";
import { HttpApiSecurity } from "effect/http-api";

/**
 * The cookie a session's token is kept in. `__Host-` makes browsers only take it over HTTPS (or
 * localhost), for the whole site, and from this host alone.
 */
export const SessionCookie = HttpApiSecurity.apiKey({ key: "__Host-lumkin_session", in: "cookie" });

const Descriptor = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  transports: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String))),
});

const Requirement = Schema.Literals(["discouraged", "preferred", "required"]);

/**
 * What the browser needs to make a passkey, as `PublicKeyCredential.parseCreationOptionsFromJSON`
 * takes it. Its arrays are mutable because the browser's types are.
 */
export const CreationOptions = Schema.Struct({
  rp: Schema.Struct({ id: Schema.optionalKey(Schema.String), name: Schema.String }),
  user: Schema.Struct({ id: Schema.String, name: Schema.String, displayName: Schema.String }),
  challenge: Schema.String,
  pubKeyCredParams: Schema.mutable(
    Schema.Array(Schema.Struct({ type: Schema.Literal("public-key"), alg: Schema.Number })),
  ),
  timeout: Schema.optionalKey(Schema.Number),
  excludeCredentials: Schema.optionalKey(Schema.mutable(Schema.Array(Descriptor))),
  authenticatorSelection: Schema.optionalKey(
    Schema.Struct({
      authenticatorAttachment: Schema.optionalKey(Schema.Literals(["platform", "cross-platform"])),
      residentKey: Schema.optionalKey(Requirement),
      requireResidentKey: Schema.optionalKey(Schema.Boolean),
      userVerification: Schema.optionalKey(Requirement),
    }),
  ),
  hints: Schema.optionalKey(
    Schema.mutable(Schema.Array(Schema.Literals(["hybrid", "security-key", "client-device"]))),
  ),
  attestation: Schema.optionalKey(Schema.Literals(["direct", "enterprise", "indirect", "none"])),
  extensions: Schema.optionalKey(Schema.Struct({ credProps: Schema.optionalKey(Schema.Boolean) })),
});

/**
 * What the browser needs to sign in with a passkey, as
 * `PublicKeyCredential.parseRequestOptionsFromJSON` takes it.
 */
export const RequestOptions = Schema.Struct({
  challenge: Schema.String,
  rpId: Schema.optionalKey(Schema.String),
  timeout: Schema.optionalKey(Schema.Number),
  userVerification: Schema.optionalKey(Requirement),
});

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
