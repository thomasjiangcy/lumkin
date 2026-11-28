import { Schema } from "effect";
import { HttpApiSecurity } from "effect/http-api";

/**
 * The cookie a session's token is kept in. `__Host-` makes browsers only take it over HTTPS (or
 * localhost), for the whole site, and from this host alone.
 */
export const SessionCookie = HttpApiSecurity.apiKey({ key: "__Host-lumkin_session", in: "cookie" });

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
