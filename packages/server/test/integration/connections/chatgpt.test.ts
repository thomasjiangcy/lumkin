import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { LanguageModel } from "effect/ai";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { TestClock } from "effect/testing";

import { ChatGpt, layer } from "#connections/chatgpt.ts";
import { Database } from "#database/database.ts";
import { Files } from "#files/local.ts";
import { chatGpt } from "#model/model.ts";
import { Secrets } from "#secrets/local.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { SignedInAsOwner } from "../browser-headers.ts";
import { calls, startEmulator } from "../emulator.ts";
import { inNewDataDirectory } from "../new-database.ts";
import { startIssuer } from "./issuer.ts";

/** The server, signing in to ChatGPT at the issuer at `issuerUrl`. */
const TestServer = (issuerUrl: string) =>
  SignedInAsOwner.pipe(
    Layer.provideMerge(
      Server.pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provideMerge(
          Layer.mergeAll(
            inNewDataDirectory(
              layer(issuerUrl).pipe(
                Layer.provide(FetchHttpClient.layer),
                Layer.provide(Secrets),
                Layer.provideMerge(Database),
                Layer.merge(Files),
              ),
            ),
            inProcess,
            toListeners,
            toWorkers,
          ),
        ),
      ),
    ),
    // Tokens expire, and the server reads the time from it too.
    Layer.provideMerge(TestClock.layer()),
  );

/** `test`, against a server signed in to nothing yet, and the issuer it signs in at. */
const withIssuer = <A, E, R>(
  test: (issuer: Effect.Success<typeof startIssuer>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const issuer = yield* startIssuer;

    return yield* test(issuer).pipe(Effect.provide(TestServer(issuer.url)));
  }).pipe(Effect.scoped);

const startSignIn = HttpClient.post("/connections/chatgpt/sign-in").pipe(
  Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Schema.Struct({ url: Schema.String }))),
  Effect.map(({ url }) => url),
);

const finish = (address: string) =>
  HttpClientRequest.post("/connections/chatgpt/finish").pipe(
    HttpClientRequest.bodyJsonUnsafe({ address }),
    HttpClient.execute,
    Effect.map((response) => response.status),
  );

const token = Effect.flatMap(ChatGpt, (chatGpt) => chatGpt.token).pipe(
  Effect.map(Option.map(Redacted.value)),
);

it.live("signs in with the address pasted back, and keeps who it is for next time", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      expect(yield* token).toEqual(Option.none());

      const first = new URL(yield* startSignIn);
      const asked = Object.fromEntries(first.searchParams);

      expect(`${first.origin}${first.pathname}`).toBe(`${issuer.url}/api/accounts/authorize`);
      expect(asked).toEqual({
        response_type: "code",
        client_id: "dynamic_agent_client",
        redirect_uri: "http://127.0.0.1:1455/auth/callback",
        scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        resource: "https://api.openai.com/v1",
        state: expect.any(String),
        nonce: expect.any(String),
        code_challenge: expect.any(String),
        code_challenge_method: "S256",
        ext_agent_host_id: expect.stringMatching(/^urn:uuid:[0-9a-f-]{36}$/),
        agent_name_hint: "Lumkin",
      });
      // As pasted, with the space a copy can pick up.
      expect(yield* finish(` ${issuer.signIn(first.href)}\n`)).toBe(204);
      expect(yield* token).toEqual(Option.some("access-1"));

      // Signing in again, it's the same host, with the client id OpenAI gave it.
      const second = yield* startSignIn;
      const again = new URL(second).searchParams;

      expect(again.get("client_id")).toBe("oaiapp-1");
      expect(again.get("ext_agent_host_id")).toBe(asked.ext_agent_host_id);
      expect(again.has("agent_name_hint")).toBe(false);
      expect(again.get("state")).not.toBe(asked.state);
      expect(yield* finish(issuer.signIn(second))).toBe(204);
      expect(yield* token).toEqual(Option.some("access-2"));
    }),
  ),
);

it.live("turns down an address from no sign-in started here, or one used already", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      const address = issuer.signIn(yield* startSignIn);
      const elsewhere = new URL(address);
      elsewhere.searchParams.set("state", "from-elsewhere");

      expect(yield* finish(elsewhere.href)).toBe(400);
      expect(yield* finish("not an address")).toBe(400);
      expect(yield* finish(address)).toBe(204);
      expect(yield* finish(address)).toBe(400);
      // Refused here, before asking OpenAI.
      expect(issuer.grants).toHaveLength(1);
    }),
  ),
);

it.live("turns down a sign-in that doesn't allow using the plan, or that OpenAI refused", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      const notThePlan = issuer.signIn(yield* startSignIn, { scope: "openid offline_access" });
      const refused = new URL(issuer.signIn(yield* startSignIn));
      refused.searchParams.set("code", "made-up");

      expect(yield* finish(notThePlan)).toBe(400);
      expect(yield* finish(refused.href)).toBe(400);
      expect(yield* token).toEqual(Option.none());
    }),
  ),
);

it.live("refreshes a token about to expire, once for any number of requests", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      yield* finish(issuer.signIn(yield* startSignIn));
      yield* TestClock.adjust("58 minutes");

      expect(yield* token).toEqual(Option.some("access-1"));

      yield* TestClock.adjust("1 minute");

      expect(yield* Effect.all([token, token, token], { concurrency: "unbounded" })).toEqual(
        Array(3).fill(Option.some("access-2")),
      );

      yield* TestClock.adjust("1 hour");

      expect(yield* token).toEqual(Option.some("access-3"));
      // Each with the refresh token the one before gave.
      expect(issuer.grants.map((grant) => grant.refresh_token)).toEqual([
        undefined,
        "refresh-1",
        "refresh-2",
      ]);
      expect(issuer.grants.map((grant) => grant.client_id)).toEqual(Array(3).fill("oaiapp-1"));
    }),
  ),
);

it.live("forgets a sign-in OpenAI no longer accepts", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      yield* finish(issuer.signIn(yield* startSignIn));
      // Used up somewhere else, say by a copy of the database.
      yield* Effect.promise(() =>
        fetch(`${issuer.url}/api/accounts/oauth/token`, {
          method: "POST",
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: "oaiapp-1",
            refresh_token: "refresh-1",
            resource: "https://api.openai.com/v1",
          }),
        }),
      );
      yield* TestClock.adjust("1 hour");

      expect(yield* token).toEqual(Option.none());
      expect(yield* token).toEqual(Option.none());
      // It wasn't tried again.
      expect(issuer.grants).toHaveLength(3);
    }),
  ),
);

it.live("asks the model with the token, refreshed when it's needed", () =>
  withIssuer((issuer) =>
    Effect.gen(function* () {
      const emulator = yield* startEmulator([
        { id: "reply", reply: [{ type: "text", text: "Hi." }] },
      ]);
      const ask = LanguageModel.streamText({ prompt: "Hello." }).pipe(
        Stream.runDrain,
        Effect.provide(chatGpt({ model: "gpt-x", apiUrl: `${emulator.url}/v1` })),
      );

      yield* finish(issuer.signIn(yield* startSignIn));
      yield* TestClock.adjust("1 hour");
      yield* ask;

      expect(issuer.grants.at(-1)).toMatchObject({ grant_type: "refresh_token" });
      expect(yield* calls(emulator.url)).toHaveLength(1);
    }),
  ),
);
