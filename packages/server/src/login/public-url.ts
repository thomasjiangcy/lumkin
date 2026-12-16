import { Config, Schema } from "effect";

export const problemWith = (url: URL): string | undefined => {
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost")) {
    return "It must start with https://, or http:// for localhost.";
  }
  if (`${url.origin}/` !== url.href) {
    return "It must be only the scheme, host and port, such as https://lumkin.example.com.";
  }
  return undefined;
};

const PublicUrl = Schema.URLFromString.check(Schema.makeFilter((url) => problemWith(url) ?? true));

export const publicUrl = Config.schema(PublicUrl, "LUMKIN_URL");
