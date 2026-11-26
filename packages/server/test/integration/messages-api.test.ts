import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { claimConversation } from "#conversation/claims.ts";
import { takeInputs } from "#conversation/inbox.ts";
import { inProcess } from "#conversation/wakeup.ts";
import { Server } from "#server.ts";
import { NewDatabase } from "./new-database.ts";

const TestServer = Server.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provideMerge(Layer.merge(NewDatabase, inProcess)),
);

const post = (url: string, body: unknown) =>
  HttpClientRequest.post(url).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const message = (text: string) => ({ content: [{ type: "text", text }] });

const read = (conversationId: number) =>
  Effect.flatMap(HttpClient.get(`/conversations/${conversationId}/events`), (response) =>
    Effect.map(response.json, (body) => ({ status: response.status, body })),
  );

it.live("starts a conversation with a message that waits to be taken", () =>
  Effect.gen(function* () {
    const started = yield* post("/conversations", message("Hi."));
    const body = yield* started.json;

    // The test database already has conversations 1 and 2.
    expect(started.status).toBe(201);
    expect(body).toEqual({ conversationId: 3, id: 1, createdAt: expect.any(Number) });
    expect(yield* read(3)).toEqual({
      status: 200,
      body: {
        events: [],
        waiting: [{ id: 1, content: message("Hi.").content, createdAt: expect.any(Number) }],
      },
    });
  }).pipe(Effect.provide(TestServer)),
);

it.live("adds a message to a conversation, and shows it once taken", () =>
  Effect.gen(function* () {
    const sent = yield* post("/conversations/1/messages", message("Hello."));

    expect(sent.status).toBe(202);
    expect(yield* sent.json).toEqual({ id: 1, createdAt: expect.any(Number) });

    const claim = Option.getOrThrow(yield* claimConversation());
    yield* takeInputs(claim);

    expect(yield* read(1)).toEqual({
      status: 200,
      body: {
        events: [
          {
            id: 1,
            conversationId: 1,
            type: "input",
            data: {
              inboxId: 1,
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

it.live("refuses a conversation that doesn't exist, and a message with no text", () =>
  Effect.gen(function* () {
    expect((yield* post("/conversations/9/messages", message("Hello."))).status).toBe(404);
    expect((yield* read(9)).status).toBe(404);
    expect((yield* post("/conversations/1/messages", { content: [] })).status).toBe(400);
    expect((yield* post("/conversations", { content: [{ type: "file", hash: "x" }] })).status).toBe(
      400,
    );
  }).pipe(Effect.provide(TestServer)),
);
