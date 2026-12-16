import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Effect } from "effect";
import { Cookies } from "effect/http";

import { SessionCookie } from "@lumkin/api/login.ts";
import { newSession, sessionCookieOptions } from "#login/sessions.ts";
import { hasOwner } from "#login/setup.ts";

const app = "http://localhost:4000";
const lifetime = 120_000;

// Like the setup link, keep the one-use secret in the fragment and out of HTTP logs.
// Cookies belong to a host, so the usual localhost session also works on Lumkin's port.
const page = `<!doctype html><meta charset="utf-8"><title>Local Lumkin</title>
<p>Signing in to local Lumkin…</p>
<script type="module">
  const key = location.hash.slice(1);
  history.replaceState(null, "", "/");
  const response = key && await fetch("/", {
    method: "POST", headers: { "Authorization": "Bearer " + key }
  }).catch(() => null);
  if (response?.ok) location.replace("${app}/");
  else document.querySelector("p").textContent = "Run pnpm dev:login for a fresh link.";
</script>`;

// Only this short-lived process knows the secret. No extra route or auth mode on the app.
export async function loginLink(filename: string) {
  const db = SqliteClient.layer({ filename });
  if (!(await Effect.runPromise(hasOwner().pipe(Effect.provide(db))))) {
    throw new Error("Set up your local Lumkin owner first.");
  }

  const secret = randomBytes(32).toString("base64url");
  const expiry = AbortSignal.timeout(lifetime);
  let used = false;
  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    );
    if (request.headers.host !== url.host || request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    if (request.method === "GET") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
      return;
    }
    if (
      request.method !== "POST" ||
      request.headers.origin !== url.origin ||
      request.headers.authorization !== "Bearer " + secret ||
      used ||
      expiry.aborted
    ) {
      response.writeHead(403).end();
      return;
    }
    used = true;
    server.close();
    void Effect.runPromise(newSession().pipe(Effect.provide(db))).then(
      (token) => {
        const cookie = Cookies.makeCookieUnsafe(SessionCookie.key, token, sessionCookieOptions);
        response.writeHead(204, { "Set-Cookie": Cookies.serializeCookie(cookie) }).end();
      },
      () => response.writeHead(500).end(),
    );
  });
  server.listen({ port: 0, host: "127.0.0.1", signal: expiry });
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a loopback port");
  const url = new URL(`http://localhost:${address.port}/#${secret}`);
  return { url, server };
}

if (import.meta.main) {
  const { LUMKIN_URL, LUMKIN_HOST, LUMKIN_PORT, LUMKIN_DATA_DIR } = process.env;
  const filename = join(import.meta.dirname, "../.lumkin/lumkin.db");
  if (
    (LUMKIN_URL ?? app) !== app ||
    (LUMKIN_HOST ?? "127.0.0.1") !== "127.0.0.1" ||
    (LUMKIN_PORT ?? "4000") !== "4000" ||
    (LUMKIN_DATA_DIR ?? ".lumkin") !== ".lumkin" ||
    (await realpath(filename).catch(() => null)) !== filename
  ) {
    throw new Error("Use the default local pnpm dev server and its existing .lumkin database.");
  }
  const health = await fetch(app + "/health", {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  if (!health?.ok) throw new Error("Start pnpm dev first.");
  const { url } = await loginLink(filename);
  console.error("Open this private link once within two minutes to sign in to local Lumkin.");
  console.log(url.href);
}
