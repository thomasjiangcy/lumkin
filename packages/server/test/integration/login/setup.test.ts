import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { isoBase64URL, isoCBOR, isoUint8Array } from "@simplewebauthn/server/helpers";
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
import { newPasskeyLink } from "#login/links.ts";
import { Server } from "#server.ts";
import { FromLumkinPages } from "../browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "../new-database.ts";

const TestServer = FromLumkinPages.pipe(
  Layer.provideMerge(
    Server.pipe(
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
    const sql = yield* SqlClient.SqlClient;
    const before = yield* HttpClient.get("/setup");

    expect(before.status).toBe(200);
    expect(before.headers["content-type"]).toContain("text/html");

    yield* sql`insert into passkeys ${sql.insert({
      credential_id: "a",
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

const passkeyFor = (challenge: string) => {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x = "", y = "" } = publicKey.export({ format: "jwk" });
  const id = randomBytes(16);
  const key = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, isoBase64URL.toBuffer(x)],
      [-3, isoBase64URL.toBuffer(y)],
    ]),
  );
  const authData = isoUint8Array.concat([
    createHash("sha256").update("localhost").digest(),
    Uint8Array.of(0x45, 0, 0, 0, 0),
    new Uint8Array(16),
    Uint8Array.of(0, id.length),
    id,
    key,
  ]);
  const attestationObject = isoCBOR.encode(
    new Map<string, string | Map<string, string> | Uint8Array>([
      ["fmt", "none"],
      ["attStmt", new Map<string, string>()],
      ["authData", authData],
    ]),
  );
  const clientData = JSON.stringify({
    type: "webauthn.create",
    challenge,
    origin: "http://localhost",
  });

  return {
    id: isoBase64URL.fromBuffer(id),
    rawId: isoBase64URL.fromBuffer(id),
    type: "public-key",
    response: {
      clientDataJSON: isoBase64URL.fromUTF8String(clientData),
      attestationObject: isoBase64URL.fromBuffer(attestationObject),
    },
    clientExtensionResults: {},
  };
};

const setUpWith = (timeZone: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const token = yield* newToken;
    const { challenge } = yield* optionsFor(token).pipe(
      Effect.flatMap((response) => response.json),
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ challenge: Schema.String }))),
    );
    const response = yield* HttpClientRequest.post("/setup").pipe(
      HttpClientRequest.bodyJsonUnsafe({ token, response: passkeyFor(challenge), timeZone }),
      HttpClient.execute,
    );
    const saved = yield* sql<{ readonly value: string }>`
      select value from settings where key = 'locale.time_zone'
    `;

    return { status: response.status, saved: saved.map(({ value }) => JSON.parse(value)) };
  });

it.live("saves the browser's time zone when the owner sets up", () =>
  Effect.gen(function* () {
    expect(yield* setUpWith("Asia/Tokyo")).toEqual({ status: 204, saved: ["Asia/Tokyo"] });
  }).pipe(Effect.provide(TestServer)),
);

it.live("sets up the owner without a time zone when the browser's isn't a real one", () =>
  Effect.gen(function* () {
    expect(yield* setUpWith("Mars/Olympus")).toEqual({ status: 204, saved: [] });
  }).pipe(Effect.provide(TestServer)),
);
