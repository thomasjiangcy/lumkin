import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { SessionCookie } from "@lumkin/api/login.ts";
import { isSession } from "#login/sessions.ts";
import { hasOwner } from "#login/setup.ts";

// Pages built by packages/web. The executable carries them as assets named `web/<path>`. From
// source, they are where `pnpm --filter @lumkin/web build` puts them.
const read = (path: string): Effect.Effect<Option.Option<Uint8Array>> =>
  sea.isSea()
    ? Effect.sync(() =>
        sea.getAssetKeys().includes(`web/${path}`)
          ? Option.some(new Uint8Array(sea.getRawAsset(`web/${path}`)))
          : Option.none(),
      )
    : Effect.tryPromise(() => readFile(join(import.meta.dirname, "../../web/dist", path))).pipe(
        Effect.option,
      );

// Pages may only run their own files, use their own fonts and pictures, and only talk to Lumkin. The terminal
// Claude Code signs in through is WebAssembly, which needs leave to compile, and it draws its rows
// with style attributes. Lumkin itself never puts HTML into a page.
const policy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const page = read("index.html").pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.die(new Error("No web pages. Run pnpm --filter @lumkin/web build.")),
      onSome: (html) =>
        Effect.succeed(
          HttpServerResponse.uint8Array(html, { contentType: "text/html; charset=utf-8" }).pipe(
            HttpServerResponse.setHeaders({
              "content-security-policy": policy,
              "cache-control": "no-store",
              "referrer-policy": "no-referrer",
            }),
          ),
        ),
    }),
  ),
);

const contentTypes: Record<string, string> = {
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  woff2: "font/woff2",
  wasm: "application/wasm",
  svg: "image/svg+xml",
};

// Only a plain file name, so that nothing outside the assets can be asked for.
const assetName = /^[\w-]+\.(js|css|woff2|wasm|svg)$/;

const asset = Effect.gen(function* () {
  const { name = "" } = yield* HttpRouter.params;
  const contentType = contentTypes[assetName.exec(name)?.[1] ?? ""];
  const file = contentType === undefined ? Option.none() : yield* read(`assets/${name}`);

  return Option.match(file, {
    onNone: () => HttpServerResponse.empty({ status: 404 }),
    onSome: (body) =>
      HttpServerResponse.uint8Array(body, { contentType }).pipe(
        // Each name has a hash of what's in it, so it never changes.
        HttpServerResponse.setHeaders({
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        }),
      ),
  });
});

/** Setting up, until Lumkin has its owner. Then there's nothing to set up, so it's the conversation. */
const setup = Effect.flatMap(Effect.orDie(hasOwner()), (owned) =>
  owned ? Effect.succeed(HttpServerResponse.redirect("/")) : page,
);

/** The conversation, for the owner only. Anyone else is sent to sign in first. */
const conversation = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const token = request.cookies[SessionCookie.key];
  const signedIn = token !== undefined && (yield* isSession(token).pipe(Effect.orDie));

  return signedIn ? yield* page : HttpServerResponse.redirect("/sign-in");
});

export const Pages = Layer.mergeAll(
  HttpRouter.add("GET", "/", conversation),
  HttpRouter.add("GET", "/setup", setup),
  HttpRouter.add("GET", "/sign-in", page),
  HttpRouter.add("GET", "/assets/:name", asset),
);
