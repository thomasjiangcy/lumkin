import { Schema, Struct } from "effect";
import { HttpApiError, HttpApiMiddleware, HttpApiSecurity } from "effect/http-api";

import { Id } from "./ids.ts";

export const SessionCookie = HttpApiSecurity.apiKey({ key: "__Host-lumkin_session", in: "cookie" });

export class SignedIn extends HttpApiMiddleware.Service<SignedIn>()("lumkin/SignedIn", {
  security: { session: SessionCookie },
  error: HttpApiError.UnauthorizedNoContent,
}) {}

export const VisitorCookie = HttpApiSecurity.apiKey({
  key: "__Host-lumkin_telegram",
  in: "cookie",
});

export class OpensNooks extends HttpApiMiddleware.Service<OpensNooks>()("lumkin/OpensNooks", {
  security: { session: SessionCookie, visitor: VisitorCookie },
  error: HttpApiError.UnauthorizedNoContent,
}) {}

export const Device = Schema.Struct({
  app: Schema.Literals(["lumkin", "safari", "chrome", "edge", "firefox", "other"]),
  system: Schema.Literals([
    "mac",
    "windows",
    "linux",
    "chromeos",
    "iphone",
    "ipad",
    "android",
    "other",
  ]),
});

export const SignIn = Schema.Struct({
  id: Id,
  device: Device,
  signedInAt: Schema.Int,
  lastUsedAt: Schema.Int,
  here: Schema.Boolean,
  unconfirmed: Schema.Boolean,
});

export const NewSignIn = SignIn.mapFields(Struct.pick(["id", "device", "signedInAt"]));

export const Passkey = Schema.Struct({
  id: Schema.String,
  device: Schema.NullOr(Device),
  madeAt: Schema.Int,
  lastUsedAt: Schema.NullOr(Schema.Int),
  unconfirmed: Schema.Boolean,
});

const Descriptor = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  transports: Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String))),
});

const Requirement = Schema.Literals(["discouraged", "preferred", "required"]);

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

export const Base64Url32 = Schema.String.check(Schema.isPattern(/^[\w-]{43}$/));

export const RequestOptions = Schema.Struct({
  challenge: Schema.String,
  rpId: Schema.optionalKey(Schema.String),
  timeout: Schema.optionalKey(Schema.Number),
  userVerification: Schema.optionalKey(Requirement),
});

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
