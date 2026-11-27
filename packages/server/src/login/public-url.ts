import { Config, Schema } from "effect";

/** What is wrong with `url` as the address people open Lumkin at, if anything. */
export const problemWith = (url: URL): string | undefined => {
  // Passkeys only work on a secure origin, and browsers treat localhost as one.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost")) {
    return "It must start with https://, or http:// for localhost.";
  }
  // A passkey belongs to a domain, and Lumkin is served from the root of one.
  if (`${url.origin}/` !== url.href) {
    return "It must be only the scheme, host and port, such as https://lumkin.example.com.";
  }
  return undefined;
};

const PublicUrl = Schema.URLFromString.check(Schema.makeFilter((url) => problemWith(url) ?? true));

/**
 * `LUMKIN_URL`, the address people open Lumkin at, such as `https://lumkin.example.com`. Passkeys
 * are tied to its domain, so it can't change once one is made.
 */
export const publicUrl = Config.schema(PublicUrl, "LUMKIN_URL");
