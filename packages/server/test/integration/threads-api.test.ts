import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { claimThread } from "#thread/claims.ts";
import { appendEvent, type NewEvent } from "#thread/events.ts";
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

const post = (url: string, body: unknown) =>
  HttpClientRequest.post(url).pipe(
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
    Effect.flatMap((response) =>
      Effect.map(response.status === 200 ? response.json : Effect.succeed(undefined), (body) => ({
        status: response.status,
        body,
      })),
    ),
  );

const start = (parentEventId: unknown) => post("/threads", { parentEventId });

const message = (text: string) => ({ content: [{ type: "text", text }] });

type Responded = Extract<NewEvent, { type: "model-responded" }>;

const responded = (content: Responded["data"]["content"]): Responded => ({
  type: "model-responded",
  data: {
    api: "test",
    provider: "test",
    model: "test",
    content,
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    stopReason: "stop",
  },
});

// In main: the owner's message (1), Lumkin calling a tool (2), and its reply (3). Then the owner's
// message in thread 2 (4).
const aTurnInMain = Effect.gen(function* () {
  yield* post("/threads/main/messages", message("Plan a trip to Kyoto."));
  const main = Option.getOrThrow(yield* claimThread());
  yield* takeInputs(main);
  yield* appendEvent(
    main,
    responded([{ type: "toolCall", id: "call-1", name: "calendar", arguments: {} }]),
  );
  yield* appendEvent(main, responded([{ type: "text", text: "Where would you like to start?" }]));

  yield* post("/threads/2/messages", message("Hi."));
  yield* takeInputs(Option.getOrThrow(yield* claimThread()));
});

it.live("starts a thread on the owner's message, and on Lumkin's reply, in main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    expect(yield* start(1)).toEqual({ status: 200, body: { id: 3 } });
    expect(yield* start(3)).toEqual({ status: 200, body: { id: 4 } });
  }).pipe(Effect.provide(TestServer)),
);

it.live("gives the thread a message already has", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    expect(yield* start(3)).toEqual({ status: 200, body: { id: 3 } });
    expect(yield* start(3)).toEqual({ status: 200, body: { id: 3 } });
  }).pipe(Effect.provide(TestServer)),
);

it.live("refuses what isn't a message in main", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;

    // A tool call, a message in another thread, and no event at all.
    for (const eventId of [2, 4, 99]) {
      expect(yield* start(eventId)).toEqual({ status: 422, body: undefined });
    }
    expect((yield* start("one")).status).toBe(400);
  }).pipe(Effect.provide(TestServer)),
);

it.live("takes messages in the thread it starts", () =>
  Effect.gen(function* () {
    yield* aTurnInMain;
    const thread = 3;
    expect(yield* start(3)).toEqual({ status: 200, body: { id: thread } });

    expect((yield* post(`/threads/${thread}/messages`, message("Where to stay?"))).status).toBe(
      202,
    );

    const read = yield* Effect.flatMap(
      HttpClient.get(`/threads/${thread}/events`),
      (response) => response.json,
    );
    expect(read).toMatchObject({ events: [], waiting: [message("Where to stay?")] });
  }).pipe(Effect.provide(TestServer)),
);
