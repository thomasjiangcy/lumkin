import { randomBytes } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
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

const post = (url: string, body: unknown) =>
  HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const challengeFrom = (url: string, body: unknown) =>
  post(url, body).pipe(
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Struct({ challenge: Schema.String }))),
    Effect.map(({ challenge }) => challenge),
  );

const signInChallenge = challengeFrom("/sign-in/options", {});

const ownerWithPasskey = Effect.gen(function* () {
  const passkey = newPasskey();
  const link = yield* newPasskeyLink(new URL("http://localhost"));
  const token = new URL(link).hash.slice(1);
  const response = passkey.register(yield* challengeFrom("/setup/options", { token }));

  expect((yield* post("/setup", { token, response })).status).toBe(204);

  return (challenge: string) =>
    Effect.map(post("/sign-in", { response: passkey.signIn(challenge) }), ({ status }) => status);
});

it.live("signs in the owner after many others have started to", () =>
  Effect.gen(function* () {
    const signIn = yield* ownerWithPasskey;
    const challenge = yield* signInChallenge;

    yield* Effect.replicateEffect(signInChallenge, 1100, { concurrency: 50, discard: true });

    expect(yield* signIn(challenge)).toBe(204);
  }).pipe(Effect.provide(TestServer)),
);

it.live("takes a challenge once, within five minutes, and only one it made", () =>
  Effect.gen(function* () {
    const signIn = yield* ownerWithPasskey;
    const used = yield* signInChallenge;
    const expired = yield* signInChallenge;
    const changed = Buffer.from(yield* signInChallenge, "base64url");
    changed.writeDoubleBE(Number.MAX_SAFE_INTEGER, 16);

    expect(yield* signIn(used)).toBe(204);
    expect(yield* signIn(used)).toBe(400);
    expect(yield* signIn(changed.toString("base64url"))).toBe(400);
    expect(yield* signIn(randomBytes(56).toString("base64url"))).toBe(400);
    expect(yield* signIn(randomBytes(32).toString("base64url"))).toBe(400);

    yield* TestClock.adjust("5 minutes");

    expect(yield* signIn(expired)).toBe(400);
    expect(yield* signIn(yield* signInChallenge)).toBe(204);
  }).pipe(Effect.provide(TestServer)),
);
