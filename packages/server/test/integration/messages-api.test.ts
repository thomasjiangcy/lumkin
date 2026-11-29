import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { claimThread } from "#thread/claims.ts";
import { takeInputs } from "#thread/queue.ts";
import { inProcess } from "#thread/wakeup.ts";
import { Database } from "#database/database.ts";
import { Files } from "#files/local.ts";
import { Server } from "#server.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory } from "./new-database.ts";

const TestServer = SignedInAsOwner.pipe(
  Layer.provideMerge(
    Server.pipe(
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(Layer.merge(inNewDataDirectory(Layer.merge(Database, Files)), inProcess)),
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

const read = (threadId: number) =>
  Effect.flatMap(HttpClient.get(`/threads/${threadId}/events`), (response) =>
    Effect.map(response.json, (body) => ({ status: response.status, body })),
  );

it.live("starts a thread with a message that waits to be taken", () =>
  Effect.gen(function* () {
    const started = yield* post("/threads", message("Hi."));
    const body = yield* started.json;

    // The test database already has threads 1 and 2.
    expect(started.status).toBe(201);
    expect(body).toEqual({ threadId: 3, id: 1, createdAt: expect.any(Number) });
    expect(yield* read(3)).toEqual({
      status: 200,
      body: {
        events: [],
        waiting: [{ id: 1, content: message("Hi.").content, createdAt: expect.any(Number) }],
      },
    });
  }).pipe(Effect.provide(TestServer)),
);

it.live("adds a message to a thread, and shows it once taken", () =>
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
              receivedAt: expect.any(Number),
              content: message("Hello.").content,
            },
            createdAt: expect.any(Number),
          },
        ],
        waiting: [],
      },
    });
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

    const started = yield* (yield* post("/threads", message("Hi."), "a")).json;
    const startedAgain = yield* post("/threads", message("Hi."), "a");
    expect(startedAgain.status).toBe(201);
    expect(yield* startedAgain.json).toEqual(started);
    expect((yield* read(3)).body).toMatchObject({ waiting: [{ id: 2 }] });
    expect((yield* read(4)).status).toBe(404);
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses a thread that doesn't exist, and a message with no text or an unknown file", () =>
  Effect.gen(function* () {
    expect((yield* post("/threads/9/messages", message("Hello."))).status).toBe(404);
    expect((yield* read(9)).status).toBe(404);
    expect((yield* post("/threads/1/messages", { content: [] })).status).toBe(400);
    expect((yield* post("/threads", message("Hi."), "")).status).toBe(400);
    // A file has to be uploaded before a message can refer to it.
    expect((yield* post("/threads", { content: [{ type: "file", hash: "x" }] })).status).toBe(422);
  }).pipe(Effect.provide(TestServer)),
);
