import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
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
      // The server reads the time from it too.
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

    // The same answer for each, so that it says nothing about which links there are.
    const refused = [replaced, "unknown"].map((token) =>
      Effect.map(optionsFor(token), (r) => r.status),
    );
    expect(yield* Effect.all(refused)).toEqual([403, 403]);

    yield* TestClock.adjust("15 minutes");

    expect((yield* optionsFor(newest)).status).toBe(403);
  }).pipe(Effect.provide(TestServer)),
);

it.live("shows the setup page until there's an owner, then goes to the conversation", () =>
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

    // As it answers, rather than where a browser would go next.
    const after = yield* HttpClient.get("/setup").pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    );

    expect(after.status).toBe(302);
    expect(after.headers.location).toBe("/");
  }).pipe(Effect.provide(TestServer)),
);
