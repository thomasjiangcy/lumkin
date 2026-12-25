import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { claimThread } from "#thread/claims.ts";
import { takeInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import * as LocalFiles from "#files/local.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory, main, nothing, owner, ServerDatabase, side } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";

const TestServer = SignedInAsOwner.pipe(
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
    ),
  ),
);

const post = (url: string, body: unknown, idempotencyKey?: string) =>
  HttpClientRequest.post(url).pipe(
    idempotencyKey === undefined
      ? (request) => request
      : HttpClientRequest.setHeader("idempotency-key", idempotencyKey),
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
  );

const message = (text: string) => ({ content: [{ type: "text", text }] });

const read = (threadId: string, query = "") =>
  Effect.flatMap(HttpClient.get(`/threads/${threadId}/events${query}`), (response) =>
    Effect.map(response.json, (body) => ({ status: response.status, body })),
  );

it.live("adds a message to the main thread by name, where it waits to be taken", () =>
  Effect.gen(function* () {
    const sent = yield* post("/threads/main/messages", message("Hi."));
    const waiting = {
      status: 200,
      body: {
        events: [],
        waiting: [
          {
            id: expect.any(String),
            content: message("Hi.").content,
            createdAt: expect.any(Number),
          },
        ],
        asks: [],
        parent: null,
        earlier: null,
        showSteps: false,
        language: "en",
        readUpTo: null,
        threads: [],
      },
    };

    expect(sent.status).toBe(202);
    expect(yield* read("main")).toEqual(waiting);
    expect(yield* read(main)).toEqual(waiting);
    expect((yield* read(side)).body).toEqual({
      parent: null,
      earlier: null,
      showSteps: false,
      language: "en",
      readUpTo: null,
      events: [],
      waiting: [],
      asks: [],
      threads: [],
    });
  }).pipe(Effect.provide(TestServer)),
);

it.live("adds a message to a thread, from the owner, and shows it once taken", () =>
  Effect.gen(function* () {
    const sent = yield* post(`/threads/${main}/messages`, message("Hello."));

    expect(sent.status).toBe(202);
    expect(yield* sent.json).toEqual({ id: expect.any(String), createdAt: expect.any(Number) });

    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);

    expect(yield* read(main)).toEqual({
      status: 200,
      body: {
        events: [
          {
            id: expect.any(String),
            seq: 1,
            threadId: main,
            type: "input",
            data: {
              queueId: expect.any(String),
              authorId: owner,
              receivedAt: expect.any(Number),
              content: message("Hello.").content,
            },
            createdAt: expect.any(Number),
          },
        ],
        waiting: [],
        asks: [],
        parent: null,
        earlier: null,
        showSteps: false,
        language: "en",
        readUpTo: null,
        threads: [],
      },
    });
  }).pipe(Effect.provide(TestServer)),
);

it.live("gives a reader only the events after the last it has, and all that's waiting", () =>
  Effect.gen(function* () {
    yield* post("/threads/main/messages", message("One."));
    yield* post("/threads/main/messages", message("Two."));
    yield* takeInputs(Option.getOrThrow(yield* claimThread()));
    yield* post("/threads/main/messages", message("Three."));

    const waiting = [
      { id: expect.any(String), content: message("Three.").content, createdAt: expect.any(Number) },
    ];

    expect((yield* read("main")).body).toMatchObject({ events: [{ seq: 1 }, { seq: 2 }], waiting });
    expect((yield* read("main", "?after=1")).body).toMatchObject({
      events: [{ seq: 2, data: { authorId: owner, content: message("Two.").content } }],
      waiting,
    });
    expect((yield* read("main", "?after=2")).body).toEqual({
      parent: null,
      earlier: null,
      showSteps: false,
      language: "en",
      readUpTo: null,
      events: [],
      waiting,
      asks: [],
      threads: [],
    });
    expect((yield* read("main", "?after=soon")).status).toBe(400);
  }).pipe(Effect.provide(TestServer)),
);

it.live("adds a message sent again with the same idempotency key only once", () =>
  Effect.gen(function* () {
    const sent = yield* (yield* post(`/threads/${main}/messages`, message("Hello."), "b")).json;
    yield* takeInputs(Option.getOrThrow(yield* claimThread()));

    const again = yield* post(`/threads/${main}/messages`, message("Hello."), "b");
    expect(again.status).toBe(202);
    expect(yield* again.json).toEqual(sent);
    expect((yield* read(main)).body).toMatchObject({ events: [{ type: "input" }], waiting: [] });
    expect((yield* post(`/threads/${side}/messages`, message("Hello."), "b")).status).toBe(422);
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses a thread that doesn't exist, and a message with no text or an unknown file", () =>
  Effect.gen(function* () {
    expect((yield* post(`/threads/${nothing}/messages`, message("Hello."))).status).toBe(404);
    expect((yield* read(nothing)).status).toBe(404);
    expect((yield* post(`/threads/${main}/messages`, { content: [] })).status).toBe(400);
    expect((yield* post(`/threads/${main}/messages`, message("Hi."), "")).status).toBe(400);
    expect((yield* post("/threads/other/messages", message("Hi."))).status).toBe(400);
    expect(
      (yield* post(`/threads/${main}/messages`, { content: [{ type: "file", hash: "x" }] })).status,
    ).toBe(422);
  }).pipe(Effect.provide(TestServer)),
);
