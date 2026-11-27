import { expect, it } from "@effect/vitest";

import { problemWith } from "./public-url.ts";

const problems = (urls: ReadonlyArray<string>) =>
  Object.fromEntries(urls.map((url) => [url, problemWith(new URL(url)) ?? "fine"]));

it("accepts only a secure origin with nothing after it", () => {
  const notSecure = "It must start with https://, or http:// for localhost.";
  const notOnlyOrigin =
    "It must be only the scheme, host and port, such as https://lumkin.example.com.";

  expect(
    problems([
      "https://lumkin.example.com",
      "https://lumkin.example.com/",
      "https://lumkin.example.com:8443",
      "http://localhost:4000",
      "http://lumkin.example.com",
      "http://127.0.0.1:4000",
      "ftp://lumkin.example.com",
      "https://lumkin.example.com/lumkin",
      "https://lumkin.example.com/?a=1",
      "https://lumkin.example.com/#setup",
      "https://me:secret@lumkin.example.com",
    ]),
  ).toEqual({
    "https://lumkin.example.com": "fine",
    "https://lumkin.example.com/": "fine",
    "https://lumkin.example.com:8443": "fine",
    "http://localhost:4000": "fine",
    "http://lumkin.example.com": notSecure,
    "http://127.0.0.1:4000": notSecure,
    "ftp://lumkin.example.com": notSecure,
    "https://lumkin.example.com/lumkin": notOnlyOrigin,
    "https://lumkin.example.com/?a=1": notOnlyOrigin,
    "https://lumkin.example.com/#setup": notOnlyOrigin,
    "https://me:secret@lumkin.example.com": notOnlyOrigin,
  });
});
