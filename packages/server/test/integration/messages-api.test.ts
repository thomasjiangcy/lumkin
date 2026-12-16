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
import { Server } from "#server.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

const TestServer = SignedInAsOwner.pipe(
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

const read = (threadId: number | "main", query = "") =>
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
        waiting: [{ id: 1, content: message("Hi.").content, createdAt: expect.any(Number) }],
        asks: [],
        parentEventId: null,
        readUpTo: null,
        threads: [],
      },
    };

    expect(sent.status).toBe(202);
    expect(yield* read("main")).toEqual(waiting);
    // In the test database the main thread is 1, and 2 is another.
    expect(yield* read(1)).toEqual(waiting);
    expect((yield* read(2)).body).toEqual({
      parentEventId: null,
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
    const sent = yield* post("/threads/1/messages", message("Hello."));

    expect(sent.status).toBe(202);
    expect(yield* sent.json).toEqual({ id: 1, createdAt: expect.any(Number) });

    const claim = Option.getOrThrow(yield* claimThread());
    yield* takeInputs(claim);

    expect(yield* read(1)).toEqual({
      status: 200,
      body: {
        events: [
          {
            id: 1,
            threadId: 1,
            type: "input",
            data: {
              queueId: 1,
              authorId: 1,
              receivedAt: expect.any(Number),
              content: message("Hello.").content,
            },
            createdAt: expect.any(Number),
          },
        ],
        waiting: [],
        asks: [],
        parentEventId: null,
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

    const waiting = [{ id: 3, content: message("Three.").content, createdAt: expect.any(Number) }];

    expect((yield* read("main")).body).toMatchObject({ events: [{ id: 1 }, { id: 2 }], waiting });
    expect((yield* read("main", "?after=1")).body).toMatchObject({
      events: [{ id: 2, data: { authorId: 1, content: message("Two.").content } }],
      waiting,
    });
    expect((yield* read("main", "?after=2")).body).toEqual({
      parentEventId: null,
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
    const sent = yield* (yield* post("/threads/1/messages", message("Hello."), "b")).json;
    yield* takeInputs(Option.getOrThrow(yield* claimThread()));

    // Also once it has been taken into the thread.
    const again = yield* post("/threads/1/messages", message("Hello."), "b");
    expect(again.status).toBe(202);
    expect(yield* again.json).toEqual(sent);
    expect((yield* read(1)).body).toMatchObject({ events: [{ type: "input" }], waiting: [] });
    expect((yield* post("/threads/2/messages", message("Hello."), "b")).status).toBe(422);
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses a thread that doesn't exist, and a message with no text or an unknown file", () =>
  Effect.gen(function* () {
    expect((yield* post("/threads/9/messages", message("Hello."))).status).toBe(404);
    expect((yield* read(9)).status).toBe(404);
    expect((yield* post("/threads/1/messages", { content: [] })).status).toBe(400);
    expect((yield* post("/threads/1/messages", message("Hi."), "")).status).toBe(400);
    // Only the main thread has a name.
    expect((yield* post("/threads/other/messages", message("Hi."))).status).toBe(400);
    // A file has to be uploaded before a message can refer to it.
    expect(
      (yield* post("/threads/1/messages", { content: [{ type: "file", hash: "x" }] })).status,
    ).toBe(422);
  }).pipe(Effect.provide(TestServer)),
);
