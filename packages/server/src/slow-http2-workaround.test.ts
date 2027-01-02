import { createSecureServer, type Http2Session } from "node:http2";
import type { AddressInfo } from "node:net";
import { getCACertificates, setDefaultCACertificates } from "node:tls";

import { expect, it } from "@effect/vitest";
import { DateTime, Effect } from "effect";

import { makeAuthority } from "#egress/certificates.ts";
import { overHttp1 } from "./slow-http2-workaround.ts";

const megabyte = 1024 ** 2;

const secureServer = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const { certificate, contextFor } = yield* Effect.promise(() => makeAuthority(now));
  const trusted = getCACertificates();
  const sessions: Array<Http2Session> = [];
  const server = createSecureServer(
    {
      allowHTTP1: true,
      SNICallback: (host, done) => {
        void contextFor(host).then((context) => done(null, context), done);
      },
    },
    ({ httpVersion }, response) => response.end(httpVersion),
  );

  server.on("session", (session) => sessions.push(session));
  yield* Effect.acquireRelease(
    Effect.sync(() => setDefaultCACertificates([...trusted, certificate])),
    () => Effect.sync(() => setDefaultCACertificates(trusted)),
  );
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      server.listen(0, "127.0.0.1", () => resume(Effect.void));
    }),
    () =>
      Effect.sync(() => {
        sessions.forEach((session) => session.destroy());
        server.close();
      }),
  );
  const { port }: AddressInfo = JSON.parse(JSON.stringify(server.address()));

  return { url: `https://localhost:${port}`, sessions };
});

it.live("still needs the download workaround: Node's fetch has little on its way at once", () =>
  Effect.gen(function* () {
    const { url, sessions } = yield* secureServer;
    const answer = (init?: RequestInit) =>
      Effect.promise(() => fetch(url, init).then((response) => response.text()));

    expect(yield* answer()).toBe("2.0");
    expect(sessions[0]?.remoteSettings.initialWindowSize).toBeLessThan(megabyte);
    expect(yield* answer(overHttp1)).toBe("1.1");
  }).pipe(Effect.scoped),
);
