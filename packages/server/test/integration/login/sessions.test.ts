import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { operatorId } from "#control/members.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { newSession } from "#login/sessions.ts";
import { inNewDataDirectory, ServerDatabase } from "../new-database.ts";
import { ServerForOne } from "../one-person.ts";

const TestServer = ServerForOne.pipe(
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
);

const status = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string>) =>
  Effect.map(HttpClient.execute(HttpClientRequest.setHeaders(request, headers)), (r) => r.status);

const read = HttpClientRequest.get("/threads/main/events");

const send = HttpClientRequest.post("/threads/main/messages").pipe(
  HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Hi." }] }),
);

const fromLumkin = (session: string) => ({
  origin: "http://localhost",
  cookie: `__Host-lumkin_session=${session}`,
});

it.live("refuses the API without a session, or once it has ended or expired", () =>
  Effect.gen(function* () {
    const ended = yield* newSession(yield* operatorId);
    const expired = yield* newSession(yield* operatorId);

    expect(yield* status(read, { origin: "http://localhost" })).toBe(401);
    expect(yield* status(read, fromLumkin(ended))).toBe(200);
    expect(yield* status(HttpClientRequest.post("/sign-out"), fromLumkin(ended))).toBe(204);
    expect(yield* status(read, fromLumkin(ended))).toBe(401);

    yield* TestClock.adjust("30 days");

    expect(yield* status(read, fromLumkin(expired))).toBe(401);
  }).pipe(Effect.provide(TestServer)),
);

it.live("keeps a session going for 30 days after its last use, in the browser too", () =>
  Effect.gen(function* () {
    const headers = fromLumkin(yield* newSession(yield* operatorId));
    const cookie = Effect.map(
      HttpClient.execute(HttpClientRequest.setHeaders(read, headers)),
      (response) => response.headers["set-cookie"],
    );

    expect(yield* cookie).toBeUndefined();
    yield* TestClock.adjust("29 days");
    expect(yield* cookie).toContain("Max-Age=2592000");
    expect(yield* cookie).toBeUndefined();
    yield* TestClock.adjust("29 days");
    expect(yield* status(read, headers)).toBe(200);
    yield* TestClock.adjust("30 days");
    expect(yield* status(read, headers)).toBe(401);
  }).pipe(Effect.provide(TestServer)),
);

it.live("lists only the sign-ins that still work", () =>
  Effect.gen(function* () {
    yield* newSession(yield* operatorId);
    yield* TestClock.adjust("20 days");
    const headers = fromLumkin(yield* newSession(yield* operatorId));
    const listed = HttpClient.execute(
      HttpClientRequest.get("/sign-ins").pipe(HttpClientRequest.setHeaders(headers)),
    ).pipe(Effect.flatMap((response) => response.json));

    expect(yield* listed).toHaveLength(2);
    yield* TestClock.adjust("10 days");
    expect(yield* listed).toHaveLength(1);
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses a change from another site, or from no page at all", () =>
  Effect.gen(function* () {
    const { cookie } = fromLumkin(yield* newSession(yield* operatorId));

    expect(
      yield* Effect.all([
        status(send, { cookie, origin: "https://elsewhere.example.com" }),
        status(send, { cookie }),
        status(send, { cookie, origin: "http://localhost" }),
      ]),
    ).toEqual([403, 403, 202]);
  }).pipe(Effect.provide(TestServer)),
);
