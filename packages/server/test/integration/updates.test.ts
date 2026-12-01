import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Layer, Option, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { claimThread } from "#thread/claims.ts";
import { toListeners } from "#updates.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toWorkers } from "#thread/stops.ts";
import { runIteration } from "#thread/worker.ts";
import { Database } from "#database/database.ts";
import { Files } from "#files/local.ts";
import { Server } from "#server.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { inNewDataDirectory } from "./new-database.ts";

const TestServer = SignedInAsOwner.pipe(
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
    ),
  ),
);

const send = (threadId: number) =>
  HttpClientRequest.post(`/threads/${threadId}/messages`).pipe(
    HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "Hi." }] }),
    HttpClient.execute,
  );

it.live("tells a listener which thread has something new, each time it does", () =>
  Effect.gen(function* () {
    // It says it is listening at once, before anything changes.
    const response = yield* HttpClient.get("/updates");
    const heard = yield* response.stream.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filter((line) => line.startsWith("data: ")),
      Stream.map((line): unknown => JSON.parse(line.slice("data: ".length))),
      Stream.take(5),
      Stream.runCollect,
      Effect.timeout(Duration.seconds(5)),
      Effect.forkScoped,
    );

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("text/event-stream");

    // A message waiting in each thread, then one of them taken and its turn finished.
    yield* send(1);
    yield* send(2);
    const claim = Option.getOrThrow(yield* claimThread());
    yield* runIteration(claim, () => Effect.succeed("done" as const));

    expect(yield* Fiber.join(heard)).toEqual([
      { type: "listening" },
      { type: "thread-changed", threadId: 1 },
      { type: "thread-changed", threadId: 2 },
      { type: "thread-changed", threadId: claim.threadId },
      { type: "thread-changed", threadId: claim.threadId },
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestServer)),
);
