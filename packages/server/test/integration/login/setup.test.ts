import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { newPasskeyLink } from "#login/links.ts";
import { FromLumkinPages } from "../browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "../new-database.ts";
import { newPasskey } from "./passkey.ts";
import { ServerForOne } from "../one-person.ts";

const TestServer = FromLumkinPages.pipe(
  Layer.provideMerge(
    ServerForOne.pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(
        Layer.mergeAll(
          inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
          inProcess,
          toListeners,
          toWorkers,
        ),
      ),
      Layer.provideMerge(TestClock.layer()),
    ),
  ),
);

const newToken = Effect.map(newPasskeyLink(new URL("http://localhost")), (link) =>
  new URL(link).hash.slice(1),
);

const optionsFor = (token: string) =>
  HttpClientRequest.post("/setup/options").pipe(
    HttpClientRequest.bodyJsonUnsafe({ token }),
    HttpClient.execute,
  );

it.live("gives passkey options only for the newest link, until it expires", () =>
  Effect.gen(function* () {
    const replaced = yield* newToken;
    const newest = yield* newToken;
    const options = yield* optionsFor(newest);

    expect(options.status).toBe(200);
    expect(yield* options.json).toMatchObject({
      rp: { id: "localhost", name: "Lumkin" },
      attestation: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });

    const refused = [replaced, "unknown"].map((token) =>
      Effect.map(optionsFor(token), (r) => r.status),
    );
    expect(yield* Effect.all(refused)).toEqual([403, 403]);

    yield* TestClock.adjust("15 minutes");

    expect((yield* optionsFor(newest)).status).toBe(403);
  }).pipe(Effect.provide(TestServer)),
);

it.live("shows the setup page until there's an owner, then goes to the thread", () =>
  Effect.gen(function* () {
    const control = yield* Control;
    const before = yield* HttpClient.get("/setup");

    expect(before.status).toBe(200);
    expect(before.headers["content-type"]).toContain("text/html");

    yield* control`insert into passkeys ${control.insert({
      credential_id: "a",
      member_id: yield* operatorId,
      public_key: new Uint8Array([1]),
      counter: 0,
      transports: "[]",
      created_at: 0,
    })}`;

    const after = yield* HttpClient.get("/setup").pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    );

    expect(after.status).toBe(302);
    expect(after.headers.location).toBe("/");
  }).pipe(Effect.provide(TestServer)),
);

const setUpWith = (timeZone: string, languages = "") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const token = yield* newToken;
    const { challenge } = yield* optionsFor(token).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ challenge: Schema.String }))),
    );
    const response = yield* HttpClientRequest.post("/setup").pipe(
      HttpClientRequest.bodyJsonUnsafe({
        token,
        response: newPasskey().register(challenge),
        timeZone,
      }),
      HttpClientRequest.setHeader("accept-language", languages),
      HttpClient.execute,
    );
    const saved = yield* sql<{ readonly key: string; readonly value: string }>`
      select key, value from settings
    `;

    return {
      status: response.status,
      saved: Object.fromEntries(saved.map(({ key, value }) => [key, JSON.parse(value)])),
    };
  });

it.live("saves the browser's time zone when the owner sets up", () =>
  Effect.gen(function* () {
    expect(yield* setUpWith("Asia/Tokyo")).toEqual({
      status: 204,
      saved: { "locale.time_zone": "Asia/Tokyo" },
    });
  }).pipe(Effect.provide(TestServer)),
);

it.live("sets up the owner without a time zone when the browser's isn't a real one", () =>
  Effect.gen(function* () {
    expect(yield* setUpWith("Mars/Olympus")).toEqual({ status: 204, saved: {} });
  }).pipe(Effect.provide(TestServer)),
);

it.live("saves the first of the browser's languages it speaks when the owner sets up", () =>
  Effect.gen(function* () {
    expect(yield* setUpWith("Asia/Shanghai", "fr-FR, zh-CN;q=0.9, en;q=0.8")).toEqual({
      status: 204,
      saved: { "locale.time_zone": "Asia/Shanghai", "locale.language": "zh-Hans" },
    });
  }).pipe(Effect.provide(TestServer)),
);

const languageOf = (path: string, languages: string) =>
  HttpClientRequest.get(path).pipe(
    HttpClientRequest.setHeader("accept-language", languages),
    HttpClient.execute,
    Effect.flatMap((response) => response.text),
    Effect.map((html) => /<html lang="([^"]*)">/.exec(html)?.[1]),
  );

it.live("serves pages in the browser's language before anyone signs in, or English", () =>
  Effect.gen(function* () {
    expect(yield* languageOf("/setup", "zh-CN,zh;q=0.9")).toBe("zh-Hans");
    expect(yield* languageOf("/sign-in", "zh-TW,en;q=0.5")).toBe("en");
    expect(yield* languageOf("/sign-in", "fr")).toBe("en");
    expect(yield* languageOf("/sign-in", "*")).toBe("en");
    expect(yield* languageOf("/sign-in", "en;q=0.1, zh-CN;q=0.9")).toBe("zh-Hans");
    expect(yield* languageOf("/sign-in", "zh-CN;q=0, en")).toBe("en");
  }).pipe(Effect.provide(TestServer)),
);
