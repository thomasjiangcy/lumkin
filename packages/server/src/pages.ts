import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { Linkable } from "@lumkin/api";
import { SessionCookie } from "@lumkin/api/login.ts";
import { isSession } from "#login/sessions.ts";
import { hasOwner } from "#login/setup.ts";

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

const assetName = /^[\w-]+\.(js|css|woff2|wasm|svg)$/;

const asset = Effect.gen(function* () {
  const { name = "" } = yield* HttpRouter.params;
  const contentType = contentTypes[assetName.exec(name)?.[1] ?? ""];
  const file = contentType === undefined ? Option.none() : yield* read(`assets/${name}`);

  return Option.match(file, {
    onNone: () => HttpServerResponse.empty({ status: 404 }),
    onSome: (body) =>
      HttpServerResponse.uint8Array(body, { contentType }).pipe(
        HttpServerResponse.setHeaders({
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        }),
      ),
  });
});

const setup = Effect.flatMap(Effect.orDie(hasOwner()), (owned) =>
  owned ? Effect.succeed(HttpServerResponse.redirect("/")) : page,
);

const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  return token !== undefined && (yield* isSession(token).pipe(Effect.orDie));
});

const mainThread = Effect.flatMap(signedIn, (yes) =>
  yes ? page : Effect.succeed(HttpServerResponse.redirect("/sign-in")),
);

const connect = Effect.gen(function* () {
  const { name = "" } = yield* HttpRouter.params;

  if (!Schema.is(Linkable)(name)) {
    return HttpServerResponse.empty({ status: 404 });
  }
  return (yield* signedIn)
    ? yield* page
    : HttpServerResponse.redirect(`/sign-in?next=${encodeURIComponent(`/connect/${name}`)}`);
});

export const Pages = Layer.mergeAll(
  HttpRouter.add("GET", "/", mainThread),
  HttpRouter.add("GET", "/setup", setup),
  HttpRouter.add("GET", "/sign-in", page),
  HttpRouter.add("GET", "/connect/:name", connect),
  HttpRouter.add("GET", "/assets/:name", asset),
);
