import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as sea from "node:sea";

import { Effect, Layer, Option, Schema } from "effect";
import { HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { type Colours, flameStyle } from "@lumkin/api/appearance.ts";
import { Id } from "@lumkin/api/ids.ts";
import { readAppearance } from "#appearance/appearance.ts";
import { isHash } from "#files/store.ts";
import { publicUrl } from "#login/public-url.ts";
import { signedIn } from "#login/sessions.ts";
import { hasOwner } from "#login/setup.ts";
import { Members } from "#member/members.ts";
import { whoOpensNooks } from "#nooks/visitors.ts";
import { isFarAway, outsideOrigin } from "#work/showing.ts";
import { browsersLanguage, ownersLanguage } from "#words.ts";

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
  "media-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const policyWithNook = `${policy}; frame-src 'self'`;

const policyForWork = (url: URL) =>
  `${policy}; frame-src ${isFarAway(url) ? outsideOrigin(url) : "http://127.0.0.1:*"}`;

const policyInTelegram = policyWithNook.replace(
  "frame-ancestors 'none'",
  "frame-ancestors https://web.telegram.org",
);

const forVisitor = Effect.gen(function* () {
  const member = yield* signedIn;

  if (Option.isNone(member)) {
    const { headers } = yield* HttpServerRequest.HttpServerRequest;

    return { language: browsersLanguage(headers) ?? "en", colours: null };
  }
  const { open } = yield* Members;

  return yield* Effect.all({
    language: ownersLanguage,
    colours: Effect.map(Effect.orDie(readAppearance()), ({ colours }) => colours),
  }).pipe(Effect.provideContext(yield* open(member.value)));
}).pipe(Effect.scoped);

const styled = (colours: Colours | null) =>
  colours === null
    ? ""
    : ` style="${Object.entries(flameStyle(colours))
        .map(([name, value]) => `${name}: ${value}`)
        .join("; ")}"`;

const pageWith = (policy: string) =>
  Effect.all([read("index.html"), forVisitor]).pipe(
    Effect.flatMap(([html, { language, colours }]) =>
      Option.match(html, {
        onNone: () => Effect.die(new Error("No web pages. Run pnpm --filter @lumkin/web build.")),
        onSome: (html) =>
          Effect.succeed(
            HttpServerResponse.text(
              new TextDecoder()
                .decode(html)
                .replace('<html lang="en">', `<html lang="${language}"${styled(colours)}>`),
              { contentType: "text/html; charset=utf-8" },
            ).pipe(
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

export const page = pageWith(policy);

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
}).pipe(HttpMiddleware.compression());

const setup = Effect.flatMap(Effect.orDie(hasOwner()), (owned) =>
  owned ? Effect.succeed(HttpServerResponse.redirect("/")) : page,
);

const forMember = Effect.flatMap(signedIn, (member) =>
  Option.isSome(member) ? page : Effect.succeed(HttpServerResponse.redirect("/sign-in")),
);

const ask = Effect.gen(function* () {
  const { id = "" } = yield* HttpRouter.params;

  if (!Schema.is(Id)(id)) {
    return HttpServerResponse.empty({ status: 404 });
  }
  return Option.isSome(yield* signedIn)
    ? yield* page
    : HttpServerResponse.redirect(`/sign-in?next=${encodeURIComponent(`/asks/${id}`)}`);
});

const live = Effect.gen(function* () {
  const { id = "" } = yield* HttpRouter.params;

  if (id !== "main" && !Schema.is(Id)(id)) {
    return HttpServerResponse.empty({ status: 404 });
  }
  return Option.isSome(yield* signedIn)
    ? yield* page
    : HttpServerResponse.redirect(`/sign-in?next=${encodeURIComponent(`/live/${id}`)}`);
});

const nooks = Effect.flatMap(signedIn, (member) =>
  Option.isSome(member)
    ? page
    : Effect.succeed(HttpServerResponse.redirect(`/sign-in?next=${encodeURIComponent("/nooks")}`)),
);

const build = Effect.gen(function* () {
  const { id } = yield* HttpRouter.params;

  if (id !== undefined && !Schema.is(Id)(id)) {
    return HttpServerResponse.empty({ status: 404 });
  }
  const { url } = yield* HttpServerRequest.HttpServerRequest;

  return Option.isSome(yield* signedIn)
    ? yield* pageWith(policyForWork(yield* Effect.orDie(publicUrl)))
    : HttpServerResponse.redirect(`/sign-in?next=${encodeURIComponent(url)}`);
});

const nook = Effect.gen(function* () {
  const { id = "" } = yield* HttpRouter.params;

  if (!Schema.is(Id)(id)) {
    return HttpServerResponse.empty({ status: 404 });
  }
  const { url } = yield* HttpServerRequest.HttpServerRequest;

  return Option.isSome(yield* whoOpensNooks)
    ? yield* pageWith(policyWithNook)
    : HttpServerResponse.redirect(`/sign-in?next=${encodeURIComponent(url)}`);
});

const download = Effect.gen(function* () {
  const { hash = "" } = yield* HttpRouter.params;

  if (!isHash(hash)) {
    return HttpServerResponse.empty({ status: 404 });
  }
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  const query = url.includes("?") ? url.slice(url.indexOf("?")) : "";

  return HttpServerResponse.redirect(
    Option.isSome(yield* signedIn)
      ? `/files/${hash}${query}`
      : `/sign-in?next=${encodeURIComponent(`/download/${hash}${query}`)}`,
  );
});

export const Pages = Layer.mergeAll(
  HttpRouter.add("GET", "/", forMember),
  HttpRouter.add("GET", "/setup", setup),
  HttpRouter.add("GET", "/invite", page),
  HttpRouter.add("GET", "/add-device", page),
  HttpRouter.add("GET", "/sign-in", page),
  HttpRouter.add("GET", "/connect-app", page),
  HttpRouter.add("GET", "/about", page),
  HttpRouter.add("GET", "/privacy", page),
  HttpRouter.add("GET", "/asks/:id", ask),
  HttpRouter.add("GET", "/mac", forMember),
  HttpRouter.add("GET", "/live/:id", live),
  HttpRouter.add("GET", "/nooks", nooks),
  HttpRouter.add("GET", "/build", build),
  HttpRouter.add("GET", "/build/:id", build),
  HttpRouter.add("GET", "/nooks/:id", nook),
  HttpRouter.add("GET", "/nooks/:id/*", nook),
  HttpRouter.add("GET", "/telegram", pageWith(policyInTelegram)),
  HttpRouter.add("GET", "/telegram/nooks/:id", pageWith(policyInTelegram)),
  HttpRouter.add("GET", "/telegram/nooks/:id/*", pageWith(policyInTelegram)),
  HttpRouter.add("GET", "/reconnect/model", forMember),
  HttpRouter.add("GET", "/reconnect/notifications", forMember),
  HttpRouter.add("GET", "/reconnect/telegram", forMember),
  HttpRouter.add("GET", "/reconnect/whatsapp", forMember),
  HttpRouter.add("GET", "/reconnect/transcription", forMember),
  HttpRouter.add("GET", "/reconnect/google", forMember),
  HttpRouter.add("GET", "/download/:hash", download),
  HttpRouter.add("GET", "/assets/:name", asset),
);
