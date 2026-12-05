import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Layer, Option, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { claimThread } from "#thread/claims.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { runIteration } from "#thread/worker.ts";
import * as LocalFiles from "#files/local.ts";
import { newSession } from "#login/sessions.ts";
import { none } from "#environment/environments.ts";
import { Server } from "#server.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory, ServerDatabase } from "./new-database.ts";

const NotSignedIn = Server.pipe(
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provideMerge(
    Layer.mergeAll(
      inNewDataDirectory(Layer.merge(ServerDatabase, LocalFiles.layer)),
      none,
      inProcess,
      toListeners,
      toWorkers,
    ),
  ),
);

const TestServer = SignedInAsOwner.pipe(Layer.provideMerge(NotSignedIn));

const send = (threadId: number) =>
  HttpClientRequest.post(`/threads/${threadId}/messages`).pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Hi." }] }),
    HttpClient.execute,
  );

/** What a stream says, until it ends or has said `most`. */
const heard = (stream: Stream.Stream<Uint8Array, unknown>, most = Infinity) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((line) => line.startsWith("data: ")),
    Stream.map((line): unknown => JSON.parse(line.slice("data: ".length))),
    Stream.take(most),
    Stream.runCollect,
    Effect.timeout(Duration.seconds(5)),
    Effect.forkScoped,
  );

it.live("tells a listener which thread has something new, each time it does", () =>
  Effect.gen(function* () {
    // It says it is listening at once, before anything changes.
    const response = yield* HttpClient.get("/updates");
    const listener = yield* heard(response.stream, 5);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("text/event-stream");

    // A message waiting in each thread, then one of them taken and its turn finished.
    yield* send(1);
    yield* send(2);
    const claim = Option.getOrThrow(yield* claimThread());
    yield* runIteration(claim, () => Effect.succeed("done" as const));

    expect(yield* Fiber.join(listener)).toEqual([
      { type: "listening" },
      { type: "thread-changed", threadId: 1 },
      { type: "thread-changed", threadId: 2 },
      { type: "thread-changed", threadId: claim.threadId },
      { type: "thread-changed", threadId: claim.threadId },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);

it.live("ends what a session hears once it signs out, and only what that session hears", () =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const signedIn = (session: string) =>
      HttpClient.mapRequest(
        client,
        HttpClientRequest.setHeaders({
          origin: "http://localhost",
          cookie: `__Host-lumkin_session=${session}`,
        }),
      );
    const leaving = signedIn(yield* newSession());
    const staying = signedIn(yield* newSession());

    // Both listening, as two open pages would be.
    const left = yield* heard((yield* leaving.get("/updates")).stream);
    const stayed = yield* heard((yield* staying.get("/updates")).stream, 2);

    expect((yield* leaving.post("/sign-out")).status).toBe(204);
    yield* send(1).pipe(Effect.provideService(HttpClient.HttpClient, staying));

    // The one that left hears nothing more, and its stream ends. The other hears on.
    expect(yield* Fiber.join(left)).toEqual([{ type: "listening" }]);
    expect(yield* Fiber.join(stayed)).toEqual([
      { type: "listening" },
      { type: "thread-changed", threadId: 1 },
    ]);
  }).pipe(Effect.scoped, Effect.provide(NotSignedIn)),
);
