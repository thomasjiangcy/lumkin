import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { Database } from "#database/database.ts";
import { Files } from "#files/local.ts";
import { newPasskeyLink } from "#login/links.ts";
import { Server } from "#server.ts";
import { FromLumkinPages } from "../browser-headers.ts";
import { inNewDataDirectory } from "../new-database.ts";

const TestServer = FromLumkinPages.pipe(
  Layer.provideMerge(
    Server.pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(
        Layer.mergeAll(
          inNewDataDirectory(Layer.merge(Database, Files)),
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
